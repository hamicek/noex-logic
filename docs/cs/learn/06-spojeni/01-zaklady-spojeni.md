# Základy spojení

Pohledy jednoho zdroje jsou skvělé pro filtrování a přetváření dat z jednoho bucketu. Ale reálné aplikace ukládají data do více bucketů — zákazníci v jednom, faktury v druhém. Spojení umožňují kombinovat záznamy z více zdrojů na základě odpovídajících položek a vytvářet tak jednotný pohled.

## Co se naučíte

- Jak definovat pohled s více zdroji ve `from`
- Jak podmínky `join` propojují záznamy napříč buckety
- Jak vybírat položky z více aliasů
- Jak inkrementální spojení udržují výsledky aktuální
- Co se stane, když záznamy nemají shodu (sémantika inner join)

## Problém

Máte bucket `invoices` a bucket `customers`. Potřebujete pohled, který zobrazuje každou fakturu spolu se jménem zákazníka. Bez spojení:

```typescript
const invoices = await store.bucket('invoices').all();
const customers = await store.bucket('customers').all();

const details = invoices.map(inv => {
  const customer = customers.find(c => (c as any).id === (inv as any).customerId);
  return {
    invoiceId: (inv as any).id,
    customerName: customer ? (customer as any).name : 'Unknown',
    total: (inv as any).total,
  };
});
```

Toto je imperativní, náchylné k chybám a neaktualizuje se při změně dat. Spojení toto řeší deklarativně.

## Vícezdrojové `from`

Pro spojení dvou bucketů je oba uveďte ve `from` se samostatnými aliasy:

```typescript
from: { i: 'invoices', c: 'customers' }
//       ^                ^
//     alias i           alias c
```

Každý alias mapuje na název bucketu. Všechny odkazy na položky v `join`, `where` a `select` používají formát `alias.field`.

## Podmínky spojení

Položka `join` specifikuje, jak se záznamy z různých zdrojů propojují. Mapuje položku z jednoho aliasu na položku z jiného:

```typescript
join: { 'i.customerId': 'c.id' }
//       ^^^^^^^^^^^^^^   ^^^^
//       levý alias.field  pravý alias.field
```

Toto je **equi-join** — spojuje záznamy, kde `invoices.customerId === customers.id`. Ve výsledcích se objeví pouze záznamy s odpovídajícími hodnotami. Je to ekvivalent SQL `INNER JOIN`.

```text
invoices                     customers
┌────┬────────────┬───────┐  ┌────┬─────────┐
│ id │ customerId │ total │  │ id │  name   │
├────┼────────────┼───────┤  ├────┼─────────┤
│ i1 │     c1     │  100  │  │ c1 │  Alice  │
│ i2 │     c1     │  200  │  │ c2 │  Bob    │
│ i3 │     c2     │  300  │  └────┴─────────┘
└────┴────────────┴───────┘

         join: { 'i.customerId': 'c.id' }

Result:
┌───────────┬──────────────┬───────┐
│ invoiceId │ customerName │ total │
├───────────┼──────────────┼───────┤
│    i1     │    Alice     │  100  │
│    i2     │    Alice     │  200  │
│    i3     │    Bob       │  300  │
└───────────┴──────────────┴───────┘
```

## Cross-alias select

Ve spojeném pohledu může `select` odkazovat na položky z **jakéhokoli** aliasu:

```typescript
select: {
  invoiceId:    'i.id',      // z invoices
  customerName: 'c.name',    // z customers
  total:        'i.total',   // z invoices
}
```

Můžete také používat výrazy, které kombinují položky z různých zdrojů:

```typescript
select: {
  invoiceId: 'i.id',
  label: { $concat: ['$c.name', ' — $', '$i.total'] },
  // "Alice — $100"
}
```

## Sémantika inner join

Spojení v noex-logic jsou **inner join**: ve výsledcích se objeví pouze záznamy s odpovídajícími protějšky.

```typescript
// Faktura i4 má customerId 'c99' — takový zákazník neexistuje
await invoices.insert({ id: 'i4', customerId: 'c99', total: 50 });

// i4 se ve spojeném pohledu NEOBJEVÍ — žádná shoda pro c99
```

Když je chybějící protějšek později přidán, řádek se automaticky objeví (pokud je pohled reaktivní):

```typescript
await customers.insert({ id: 'c99', name: 'Charlie' });
// Nyní se i4 objeví: { invoiceId: 'i4', customerName: 'Charlie', total: 50 }
```

## Inkrementální aktualizace

Když je nastaveno `reactive: true`, spojené pohledy se aktualizují inkrementálně:

| Změna | Efekt |
|-------|-------|
| Vložení do levé tabulky | Nové spojené řádky (pokud existuje odpovídající protějšek) |
| Vložení do pravé tabulky | Nové spojené řádky pro všechny odpovídající levé záznamy |
| Smazání z levé tabulky | Odebere odpovídající spojené řádky |
| Smazání z pravé tabulky | Odebere **všechny** spojené řádky odkazující na tento záznam |
| Aktualizace položky mimo klíč spojení | Aktualizuje výstupní hodnoty v existujících spojených řádcích |
| Aktualizace položky klíče spojení | Přesune řádek k novému protějšku (nebo odebere, pokud shoda neexistuje) |

## Kompletní příklad: Detail faktur

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'join-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('customers', {
    key: 'id',
    schema: {
      id:   { type: 'string', required: true },
      name: { type: 'string', required: true },
    },
  });

  await store.defineBucket('invoices', {
    key: 'id',
    schema: {
      id:         { type: 'string', required: true },
      customerId: { type: 'string', required: true },
      total:      { type: 'number', required: true },
      status:     { type: 'string', required: true },
    },
  });

  const customers = store.bucket('customers');
  const invoices = store.bucket('invoices');

  await customers.insert({ id: 'c1', name: 'Alice' });
  await customers.insert({ id: 'c2', name: 'Bob' });

  await invoices.insert({ id: 'i1', customerId: 'c1', total: 100, status: 'paid' });
  await invoices.insert({ id: 'i2', customerId: 'c1', total: 200, status: 'pending' });
  await invoices.insert({ id: 'i3', customerId: 'c2', total: 300, status: 'paid' });

  // Spojení faktur se zákazníky
  await logic.defineView({
    name: 'invoiceDetails',
    from: { i: 'invoices', c: 'customers' },
    join: { 'i.customerId': 'c.id' },
    select: {
      invoiceId: 'i.id',
      customerName: 'c.name',
      total: 'i.total',
      status: 'i.status',
    },
    orderBy: [{ field: 'total', direction: 'desc' }],
    reactive: true,
  });

  console.log('Invoice Details:');
  for (const row of logic.queryView('invoiceDetails')) {
    const r = row as any;
    console.log(`  ${r.invoiceId}: ${r.customerName} — $${r.total} (${r.status})`);
  }
  // Invoice Details:
  //   i3: Bob — $300 (paid)
  //   i2: Alice — $200 (pending)
  //   i1: Alice — $100 (paid)

  // Přidání nové faktury — pohled se automaticky aktualizuje
  await invoices.insert({ id: 'i4', customerId: 'c2', total: 450, status: 'pending' });
  await logic.settle();

  console.log('\nAfter new invoice:');
  for (const row of logic.queryView('invoiceDetails')) {
    const r = row as any;
    console.log(`  ${r.invoiceId}: ${r.customerName} — $${r.total} (${r.status})`);
  }
  // After new invoice:
  //   i4: Bob — $450 (pending)
  //   i3: Bob — $300 (paid)
  //   i2: Alice — $200 (pending)
  //   i1: Alice — $100 (paid)

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Mějme bucket `products` (položky: `id`, `name`, `price`) a bucket `categories` (položky: `id`, `label`), kde produkty mají položku `categoryId`:

1. Definujte pohled s názvem `productCatalog`, který spojuje produkty s kategoriemi
2. Zobrazte `name`, `categoryLabel` (z categories) a `price`
3. Řaďte podle `categoryLabel` vzestupně, poté `price` sestupně

<details>
<summary>Řešení</summary>

```typescript
await logic.defineView({
  name: 'productCatalog',
  from: { p: 'products', cat: 'categories' },
  join: { 'p.categoryId': 'cat.id' },
  select: {
    name: 'p.name',
    categoryLabel: 'cat.label',
    price: 'p.price',
  },
  orderBy: [
    { field: 'categoryLabel' },
    { field: 'price', direction: 'desc' },
  ],
});
```

**Klíčové body:**

- Alias `cat` se používá pro `categories`, aby zůstal krátký
- `join` propojuje `p.categoryId` s `cat.id`
- `select` čerpá položky z obou aliasů
- Vícenásobné `orderBy`: primární řazení podle kategorie, sekundární podle ceny sestupně

</details>

## Shrnutí

- **Vícezdrojové `from`** uvádí více bucketů s aliasy: `{ i: 'invoices', c: 'customers' }`
- **`join`** specifikuje podmínky equi-join: `{ 'i.customerId': 'c.id' }`
- Spojení jsou **inner join** — objeví se pouze záznamy s odpovídajícími protějšky
- **`select`** může odkazovat na položky z jakéhokoli aliasu ve spojení
- Výrazy v `select` mohou kombinovat data z více zdrojů
- S **`reactive: true`** se spojení aktualizují inkrementálně při vložení, aktualizaci a smazání
- Vložení chybějícího protějšku spojení **přidá** dříve nespárované řádky
- Smazání protějšku spojení **odebere všechny** řádky, které na něj odkazují

## API Reference

- [Odvozené pohledy](../../reference/derived-views.md) — `DerivedViewDefinition`, `join`
- [View Compiler](../../reference/view-compiler.md) — Kompilace spojení a strategie

---

Další: [Dotazy více zdrojů](./02-dotazy-vice-zdroju.md)
