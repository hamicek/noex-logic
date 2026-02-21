# Reaktivní pohledy

Dosud pohledy materializovaly své výsledky jednorázově v okamžiku definice. Když je dotazujete později, dostanete snímek z toho okamžiku. Ale co když se podkladová data změní? S `reactive: true` se pohledy **automaticky re-materializují**, když jsou zdrojová data vložena, aktualizována nebo smazána — bez nutnosti ručního obnovení.

## Co se naučíte

- Jak aktivovat reaktivitu pomocí `reactive: true`
- Jak funguje reaktivní pipeline (události store -> obnovení pohledu -> notifikace odběratelů)
- Rozdíl mezi reaktivními a nereaktivními pohledy
- Jak inkrementální strategie udržují reaktivní pohledy efektivní
- Kdy reaktivitu použít (a kdy ne)

## Reaktivní vs. nereaktivní

| Aspekt | Nereaktivní (výchozí) | Reaktivní |
|--------|----------------------|-----------|
| **Materializace** | Jednou, při `defineView()` | Při definici + při každé změně zdroje |
| **Event listenery** | Žádné | Nastavené na všech zdrojových bucketech |
| **Výsledky `queryView()`** | Snímek z doby definice | Vždy aktuální |
| **Výkonnostní náklady** | Nulové po definici | Náklady na obnovení při každé mutaci |
| **Případ užití** | Statické reporty, jednorázové dotazy | Živé dashboardy, real-time feedy |

## Aktivace reaktivity

Přidejte `reactive: true` do jakékoli definice pohledu:

```typescript
await logic.defineView({
  name: 'activeOrders',
  from: { o: 'orders' },
  where: { 'o.status': 'active' },
  select: {
    id: 'o.id',
    total: 'o.total',
    customer: 'o.customerName',
  },
  reactive: true,  // ← to je vše, co potřebujete
});
```

Od tohoto okamžiku jakýkoli insert, update nebo delete na bucketu `orders` spustí re-materializaci pohledu `activeOrders`.

## Reaktivní pipeline

Zde je, co se stane, když se změní zdrojová data:

```text
  Mutace store (insert/update/delete)
        │
        ▼
  ┌─────────────────┐
  │  Událost bucketu │  Store emituje 'bucket.orders.inserted' (nebo .updated/.deleted)
  └─────────────────┘
        │
        ▼
  ┌─────────────────┐
  │  ViewManager     │  Event listener ji zachytí
  │  listener        │
  └─────────────────┘
        │
        ├── Je delta relevantní? (kontrola where filtru)
        │   Ne → přeskočit (žádná zbytečná práce)
        │   Ano ↓
        │
        ▼
  ┌─────────────────┐
  │  Inkrementální   │  Pokud je to možné, aplikovat delta na existující výsledky
  │  nebo plné       │  Jinak znovu načíst všechny zdroje a re-materializovat
  │  obnovení        │
  └─────────────────┘
        │
        ▼
  ┌─────────────────┐
  │  Notifikace      │  Zavolat všechny callbacky odběratelů s novými výsledky
  │  odběratelů      │
  └─────────────────┘
```

### Kontrola relevance

Před obnovením systém kontroluje, zda je změna pro pohled relevantní. Například pokud pohled má `where: { 'o.status': 'active' }` a je vložena objednávka se `status: 'pending'`, obnovení je zcela přeskočeno — nový záznam by výsledky pohledu neovlivnil.

### Inkrementální vs. plné obnovení

Systém vybere nejefektivnější strategii obnovení:

| Typ pohledu | Strategie | Chování |
|-------------|-----------|---------|
| Jeden zdroj, bez groupBy | `incremental-simple` | Přidat/odebrat/aktualizovat jeden řádek |
| Dva zdroje s joinem | `incremental-join` | Aktualizovat join index, přepočítat dotčené řádky |
| Jeden zdroj s groupBy | `incremental-aggregate` | Aktualizovat agregovaný stav pro dotčenou skupinu |
| Více zdrojů + groupBy, pohled-na-pohled | `full` | Znovu načíst všechny zdroje, přepočítat vše |

Inkrementální strategie se vyhýbají opětovnému čtení celého datasetu, díky čemuž jsou reaktivní pohledy efektivní i při častých mutacích.

## Reaktivita s různými typy pohledů

### Reaktivní pohled s jedním zdrojem

```typescript
await logic.defineView({
  name: 'expensiveProducts',
  from: { p: 'products' },
  where: { 'p.price': { $gt: 100 } },
  select: { id: 'p.id', name: 'p.name', price: 'p.price' },
  reactive: true,
});

// Vložení levného produktu → pohled neovlivněn
await store.bucket('products').insert({ id: 'p1', name: 'Pen', price: 5 });

// Vložení drahého produktu → pohled se aktualizuje
await store.bucket('products').insert({ id: 'p2', name: 'Laptop', price: 999 });
await logic.settle();

console.log(logic.queryView('expensiveProducts'));
// → [{ id: 'p2', name: 'Laptop', price: 999 }]
```

### Reaktivní pohled s joinem

```typescript
await logic.defineView({
  name: 'orderDetails',
  from: { o: 'orders', c: 'customers' },
  join: { 'o.customerId': 'c.id' },
  select: {
    orderId: 'o.id',
    customerName: 'c.name',
    total: 'o.total',
  },
  reactive: true,
});
```

Změny v `orders` nebo `customers` spustí obnovení.

### Reaktivní agregační pohled

```typescript
await logic.defineView({
  name: 'salesByStatus',
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    total: { $sum: 'o.total' },
    count: { $count: '*' },
  },
  reactive: true,
});
```

Vložení nové objednávky inkrementálně aktualizuje pouze agregáty dotčené skupiny.

## Reaktivita pohled-na-pohled

Když reaktivní pohled odkazuje na jiný pohled pomocí `@viewName`, změny se kaskádově šíří:

```typescript
await logic.defineView({
  name: 'paidOrders',
  from: { o: 'orders' },
  where: { 'o.status': 'paid' },
  select: { id: 'o.id', total: 'o.total' },
  reactive: true,
});

await logic.defineView({
  name: 'paidSummary',
  from: { po: '@paidOrders' },
  groupBy: 'po.id', // jen pro agregaci
  select: {
    totalRevenue: { $sum: 'po.total' },
    orderCount: { $count: '*' },
  },
  reactive: true,
});
```

Když je vložena nová zaplacená objednávka -> `paidOrders` se aktualizuje -> `paidSummary` se kaskádově aktualizuje také.

## Kompletní příklad: Živý dashboard

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'reactive-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:     { type: 'string', required: true },
      status: { type: 'string', required: true },
      total:  { type: 'number', required: true },
    },
  });

  // Reaktivní pohled: součty podle statusu
  await logic.defineView({
    name: 'dashboard',
    from: { o: 'orders' },
    groupBy: 'o.status',
    select: {
      status: 'o.status',
      total: { $sum: 'o.total' },
      count: { $count: '*' },
    },
    orderBy: [{ field: 'total', direction: 'desc' }],
    reactive: true,
  });

  const orders = store.bucket('orders');

  // Počáteční data
  await orders.insert({ id: '1', status: 'paid', total: 100 });
  await orders.insert({ id: '2', status: 'paid', total: 200 });
  await orders.insert({ id: '3', status: 'pending', total: 50 });
  await logic.settle();

  console.log('Počáteční dashboard:');
  for (const row of logic.queryView('dashboard')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count})`);
  }
  // paid: $300 (2)
  // pending: $50 (1)

  // Přijde nová objednávka — dashboard se automaticky aktualizuje
  await orders.insert({ id: '4', status: 'paid', total: 500 });
  await logic.settle();

  console.log('\nPo nové zaplacené objednávce:');
  for (const row of logic.queryView('dashboard')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count})`);
  }
  // paid: $800 (3)
  // pending: $50 (1)

  // Aktualizace statusu objednávky
  await orders.update('3', { id: '3', status: 'paid', total: 50 });
  await logic.settle();

  console.log('\nPo přesunu pending → paid:');
  for (const row of logic.queryView('dashboard')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count})`);
  }
  // paid: $850 (4)

  await logic.destroy();
  await store.stop();
}

main();
```

## Kdy použít reaktivitu

**Použijte `reactive: true` když:**
- Budujete real-time dashboardy nebo živé feedy
- UI komponenty se potřebují udržovat v synchronizaci se změnami dat
- Přihlašujete se k odběru aktualizací pohledů (popsáno v další kapitole)

**Ponechte `reactive: false` (výchozí) když:**
- Spouštíte jednorázové reporty nebo exporty
- Dotazujete data, která se nemění často
- Výkon je kritický a vy sami řídíte, kdy se znovu dotazovat

## Cvičení

Vytvořte dva reaktivní pohledy na bucket `products` (s položkami `id`, `name`, `price`, `category`):

1. **`cheapProducts`** — produkty s cenou < 50, zobrazující `id`, `name`, `price`
2. **`categoryStats`** — seskupené podle `category`, zobrazující `category`, `avgPrice` (průměr), `count`

Poté vložte nějaké produkty a ověřte, že se oba pohledy aktualizují po `settle()`.

<details>
<summary>Řešení</summary>

```typescript
await logic.defineView({
  name: 'cheapProducts',
  from: { p: 'products' },
  where: { 'p.price': { $lt: 50 } },
  select: { id: 'p.id', name: 'p.name', price: 'p.price' },
  reactive: true,
});

await logic.defineView({
  name: 'categoryStats',
  from: { p: 'products' },
  groupBy: 'p.category',
  select: {
    category: 'p.category',
    avgPrice: { $avg: 'p.price' },
    count: { $count: '*' },
  },
  reactive: true,
});

// Vložení produktů
await store.bucket('products').insert({ id: 'p1', name: 'Pen', price: 5, category: 'office' });
await store.bucket('products').insert({ id: 'p2', name: 'Laptop', price: 999, category: 'tech' });
await store.bucket('products').insert({ id: 'p3', name: 'Notebook', price: 15, category: 'office' });
await logic.settle();

console.log(logic.queryView('cheapProducts'));
// → [{ id: 'p1', name: 'Pen', price: 5 }, { id: 'p3', name: 'Notebook', price: 15 }]

console.log(logic.queryView('categoryStats'));
// → [{ category: 'office', avgPrice: 10, count: 2 }, { category: 'tech', avgPrice: 999, count: 1 }]
```

**Klíčové body:**

- Oba pohledy mají `reactive: true`
- Po vložení zavolejte `logic.settle()` před ověřením
- Pohled levných produktů ignoruje laptop (cena > 50)
- Statistiky kategorií agregují napříč všemi produkty

</details>

## Shrnutí

- **`reactive: true`** způsobí, že se pohled automaticky obnoví při změnách zdrojových dat
- Systém používá **události store** k detekci změn a spouští obnovovací pipeline
- **Kontroly relevance** přeskakují zbytečná obnovení (např. odfiltrované inserty)
- **Inkrementální strategie** (simple, join, aggregate) se vyhýbají plnému přepočtu, když je to možné
- **Reaktivita pohled-na-pohled** se kaskádově šíří: změna rodičovského pohledu -> obnovení podřízeného pohledu
- Vždy zavolejte **`logic.settle()`** před čtením výsledků po mutaci
- Reaktivitu používejte pro živá data; přeskočte ji pro statické reporty

## Reference API

- [Odvozené pohledy](../../reference/derived-views.md) — `DerivedViewDefinition.reactive`
- [View Compiler](../../reference/view-compiler.md) — Materializační strategie

---

Další: [Odběr a odhlášení](./02-odber-a-odhlaseni.md)
