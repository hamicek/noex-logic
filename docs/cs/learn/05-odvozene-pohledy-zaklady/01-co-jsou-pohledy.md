# Co jsou odvozené pohledy?

Vypočítané položky přidávají kalkulované hodnoty k jednotlivým záznamům. Co ale když potřebujete vidět data **napříč** záznamy — filtrovat objednávky podle stavu, vybrat konkrétní položky nebo kombinovat data z více bucketů? Přesně to dělají odvozené pohledy. Jsou to deklarativní dotazy, které definujete jednou, a systém je materializuje a (volitelně) automaticky udržuje aktuální.

## Co se naučíte

- Jaký problém odvozené pohledy řeší
- Rozhraní `DerivedViewDefinition`
- Jak vytvořit pohled pomocí `defineView()`
- Jak dotazovat pohled pomocí `queryView()`
- Jak odebrat pohled pomocí `dropView()`
- Introspekci pomocí `listViews()` a `explainView()`

## Problém

Představte si, že máte bucket `orders` a často potřebujete:

- Všechny objednávky se stavem "shipped"
- Pouze položky `id`, `customer` a `total`
- Seřazené podle total, od nejvyšší

Bez pohledů byste tuto logiku psali pokaždé znovu:

```typescript
const allOrders = await store.bucket('orders').all();
const shipped = allOrders
  .filter(o => (o as any).status === 'shipped')
  .map(o => ({
    id: (o as any).id,
    customer: (o as any).customer,
    total: (o as any).total,
  }))
  .sort((a, b) => b.total - a.total);
```

Toto je imperativní, opakující se a neaktualizuje se automaticky při změně dat. Odvozené pohledy řeší všechny tři problémy.

## DerivedViewDefinition

Pohled se definuje objektem `DerivedViewDefinition`:

```typescript
interface DerivedViewDefinition {
  name: string;                            // unikátní název pohledu
  from: Record<string, string>;            // alias → bucket (nebo '@viewName')
  join?: Record<string, string>;           // podmínky spojení
  where?: Record<string, unknown>;         // podmínky filtru
  groupBy?: string | string[];             // seskupení pro agregaci
  select: Record<string, string | Expression>;  // výstupní položky
  reactive?: boolean;                      // automatická aktualizace při změnách
  orderBy?: { field: string; direction?: 'asc' | 'desc' }[];
  limit?: number;                          // maximální počet výsledků
}
```

V této kapitole se zaměříme na základní položky:

| Položka | Účel |
|---------|------|
| `name` | Unikátní identifikátor pohledu |
| `from` | Datové zdroje — mapuje aliasy na názvy bucketů |
| `select` | Výstupní položky — co pohled vrací |
| `where` | Podmínky filtru (podrobně v [5.3](./03-filtrovani-a-vyber.md)) |
| `orderBy` | Pořadí řazení (v [5.3](./03-filtrovani-a-vyber.md)) |
| `limit` | Maximální počet výsledků (v [5.3](./03-filtrovani-a-vyber.md)) |

Ostatní položky (`join`, `groupBy`, `reactive`) jsou pokryty v pozdějších kapitolách.

## Pipeline pohledu

Při dotazu na pohled data procházejí pipeline:

```text
  Zdrojová data (z bucketů)
        │
        ▼
  ┌─────────────┐
  │    Join      │  Kombinace záznamů z více zdrojů
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Filter     │  Aplikace podmínek 'where'
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   GroupBy    │  Seskupení a agregace (pokud je specifikováno)
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Select     │  Výběr a transformace výstupních položek
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   OrderBy    │  Řazení výsledků
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Limit      │  Oříznutí na maximální počet
  └─────────────┘
        │
        ▼
  Výsledky pohledu
```

Pro jednoduché pohledy jednoho zdroje jsou relevantní pouze Filter → Select → OrderBy → Limit.

## Vytvoření pohledu

Použijte `logic.defineView()` s definičním objektem:

```typescript
await logic.defineView({
  name: 'shippedOrders',
  from: { o: 'orders' },
  where: { 'o.status': 'shipped' },
  select: {
    id: 'o.id',
    customer: 'o.customer',
    total: 'o.total',
  },
  orderBy: [{ field: 'total', direction: 'desc' }],
});
```

Rozeberme si to:

- **`name: 'shippedOrders'`** — unikátní identifikátor pohledu
- **`from: { o: 'orders' }`** — použij bucket `orders` s aliasem `o`
- **`where: { 'o.status': 'shipped' }`** — zahrň pouze záznamy, kde `status === 'shipped'`
- **`select`** — výstup tří položek, každá odkazuje na `alias.field`
- **`orderBy`** — řazení podle `total` sestupně

Alias `o` je krátký název, který si zvolíte pro bucket `orders`. Všechny odkazy na položky ve `where` a `select` používají formát `alias.field`.

## Dotazování pohledu

Použijte `logic.queryView()` pro získání aktuálních výsledků:

```typescript
const results = logic.queryView('shippedOrders');
console.log(results);
// [
//   { id: 'o3', customer: 'Alice', total: 500 },
//   { id: 'o1', customer: 'Bob', total: 350 },
// ]
```

`queryView()` vrací pole prostých objektů s položkami definovanými v `select`. Výsledky jsou **materializované** — vypočítané při definici pohledu a uložené v cache. Volání `queryView()` vrací kopii cachovaných výsledků, takže je rychlé.

## Odebrání pohledu

Použijte `logic.dropView()` pro odebrání pohledu:

```typescript
const dropped = await logic.dropView('shippedOrders');
console.log(dropped); // true

const again = await logic.dropView('shippedOrders');
console.log(again);   // false — již odebráno
```

Po odebrání `queryView('shippedOrders')` vyhodí `ViewError`.

## Názvy pohledů musí být unikátní

Definice pohledu s názvem, který již existuje, vyhodí chybu:

```typescript
await logic.defineView({ name: 'myView', from: { o: 'orders' }, select: { id: 'o.id' } });

// Vyhodí: 'View "myView" already exists'
await logic.defineView({ name: 'myView', from: { o: 'orders' }, select: { id: 'o.id' } });
```

Nejprve odeberte existující pohled, pokud ho chcete předefinovat.

## Introspekce

### listViews()

Získejte přehled všech definovaných pohledů:

```typescript
const views = logic.listViews();
// [
//   { name: 'shippedOrders', from: { o: 'orders' }, reactive: false, resultCount: 2 },
//   { name: 'topProducts', from: { p: 'products' }, reactive: true, resultCount: 10 },
// ]
```

### explainView()

Získejte strukturální vysvětlení, jak pohled odvozuje svá data:

```typescript
const explanation = logic.explainView('shippedOrders');
// {
//   name: 'shippedOrders',
//   sources: { o: 'orders' },
//   joins: {},
//   filters: { 'o.status': 'shipped' },
//   groupBy: [],
//   select: { id: 'o.id', customer: 'o.customer', total: 'o.total' },
//   dependencies: [],
// }
```

To je užitečné pro ladění a pochopení toho, jak je pohled sestaven.

## Kompletní příklad: Dashboard stavu objednávek

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'view-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      customer: { type: 'string', required: true },
      status:   { type: 'string', required: true },
      total:    { type: 'number', required: true },
    },
  });

  const orders = store.bucket('orders');
  await orders.insert({ id: 'o1', customer: 'Alice', status: 'shipped', total: 350 });
  await orders.insert({ id: 'o2', customer: 'Bob', status: 'pending', total: 120 });
  await orders.insert({ id: 'o3', customer: 'Charlie', status: 'shipped', total: 500 });
  await orders.insert({ id: 'o4', customer: 'Diana', status: 'cancelled', total: 80 });
  await orders.insert({ id: 'o5', customer: 'Eve', status: 'pending', total: 200 });

  // Pohled 1: Odeslané objednávky, seřazené podle total (sestupně)
  await logic.defineView({
    name: 'shippedOrders',
    from: { o: 'orders' },
    where: { 'o.status': 'shipped' },
    select: {
      id: 'o.id',
      customer: 'o.customer',
      total: 'o.total',
    },
    orderBy: [{ field: 'total', direction: 'desc' }],
  });

  // Pohled 2: Čekající objednávky
  await logic.defineView({
    name: 'pendingOrders',
    from: { o: 'orders' },
    where: { 'o.status': 'pending' },
    select: {
      id: 'o.id',
      customer: 'o.customer',
      total: 'o.total',
    },
  });

  console.log('Shipped:');
  for (const order of logic.queryView('shippedOrders')) {
    console.log(`  ${(order as any).customer}: $${(order as any).total}`);
  }
  // Shipped:
  //   Charlie: $500
  //   Alice: $350

  console.log('Pending:');
  for (const order of logic.queryView('pendingOrders')) {
    console.log(`  ${(order as any).customer}: $${(order as any).total}`);
  }
  // Pending:
  //   Bob: $120
  //   Eve: $200

  // Introspekce
  const allViews = logic.listViews();
  console.log(`Total views: ${allViews.length}`);
  // Total views: 2

  for (const view of allViews) {
    console.log(`  ${view.name}: ${view.resultCount} results`);
  }
  //   shippedOrders: 2 results
  //   pendingOrders: 2 results

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Mějme bucket `products` s položkami `id`, `name`, `category`, `price` a `inStock` (boolean). Definujte dva pohledy:

1. **`availableProducts`** — všechny produkty, kde `inStock` je `true`, zobrazující `id`, `name` a `price`
2. **`cheapProducts`** — všechny produkty s `price` nižší než 50, zobrazující `name` a `price`, seřazené podle price vzestupně, omezené na 5 výsledků

<details>
<summary>Řešení</summary>

```typescript
await logic.defineView({
  name: 'availableProducts',
  from: { p: 'products' },
  where: { 'p.inStock': true },
  select: {
    id: 'p.id',
    name: 'p.name',
    price: 'p.price',
  },
});

await logic.defineView({
  name: 'cheapProducts',
  from: { p: 'products' },
  where: { 'p.price': { $lt: 50 } },
  select: {
    name: 'p.name',
    price: 'p.price',
  },
  orderBy: [{ field: 'price', direction: 'asc' }],
  limit: 5,
});
```

**Klíčové body:**

- Alias `p` je libovolný — mohli byste použít `prod` nebo jakýkoli název
- `where` používá prostou rovnost pro `inStock` a operátor `$lt` pro `price`
- `orderBy` odkazuje na název výstupní položky `price`, ne `p.price`
- `limit: 5` omezí výsledky po řazení

</details>

## Shrnutí

- **Odvozené pohledy** jsou deklarativní dotazy nad buckety ve store — definujte jednou, dotazujte kdykoli
- `DerivedViewDefinition` popisuje pohled: `name`, `from`, `where`, `select`, `orderBy`, `limit`
- **`from`** mapuje aliasy na názvy bucketů — všude používejte formát `alias.field`
- **`defineView()`** validuje, zkompiluje a okamžitě materializuje pohled
- **`queryView()`** vrací kopii cachovaných výsledků — rychle a synchronně
- **`dropView()`** odebere pohled a uklidí odběry
- Názvy pohledů musí být **unikátní** — nejprve odeberte, abyste mohli předefinovat
- **`listViews()`** a **`explainView()`** poskytují introspekci

## API Reference

- [Odvozené pohledy](../../reference/derived-views.md) — `defineView()`, `queryView()`, `DerivedViewDefinition`

---

Další: [Pohledy jednoho zdroje](./02-pohledy-jednoho-zdroje.md)
