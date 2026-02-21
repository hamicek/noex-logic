# Dotazy více zdrojů

Spojení dvou tabulek pokrývá mnoho případů použití, ale reálné aplikace často potřebují data ze tří a více zdrojů — objednávky spojené se zákazníky A produkty, nebo účetní zápisy spojené s účty A nákladovými středisky. Tato kapitola pokrývá vícezdrojová spojení, filtrování po spojení a výkonnostní aspekty.

## Co se naučíte

- Jak spojit tři a více zdrojů
- Jak podmínky spojení propojují nové zdroje s existujícími
- Jak filtry `where` fungují se spojenými daty
- Jak `orderBy` a `limit` interagují se spojeními
- Výkonnostní aspekty vícezdrojových pohledů

## Trojcestná spojení

Pro spojení tří zdrojů uveďte všechny tři ve `from` a zadejte podmínky spojení pro každý:

```typescript
{
  from: { o: 'orders', c: 'customers', p: 'products' },
  join: {
    'o.customerId': 'c.id',
    'o.productId':  'p.id',
  },
  select: {
    orderId:      'o.id',
    customerName: 'c.name',
    productName:  'p.name',
    total:        'o.total',
  },
}
```

### Jak vícezdrojová spojení fungují

Systém zpracovává zdroje sekvenčně. První alias ve `from` se stane levým vstupem a každý následující alias je spojen s akumulovaným výsledkem:

```text
Krok 1: Začni s orders (alias o)
        ┌──────────────────────┐
        │     orders (o)       │
        └──────────┬───────────┘
                   │
Krok 2: Spoj customers (alias c) na o.customerId = c.id
        ┌──────────┴───────────┐
        │   orders × customers │
        └──────────┬───────────┘
                   │
Krok 3: Spoj products (alias p) na o.productId = p.id
        ┌──────────┴───────────┐
        │  o × c × products    │
        └──────────────────────┘
```

Každý nový zdroj musí mít alespoň jednu podmínku spojení propojující ho s již spojeným aliasem. Pokud zdroj nemá žádnou podmínku spojení odpovídající existujícím aliasům, vytvoří **cross join** (kartézský součin) — což obvykle není to, co chcete.

## Filtrování po spojení

Klauzule `where` je aplikována **po** spojení. To znamená, že můžete filtrovat podle položek z jakéhokoli aliasu:

```typescript
{
  from: { o: 'orders', c: 'customers', p: 'products' },
  join: {
    'o.customerId': 'c.id',
    'o.productId':  'p.id',
  },
  where: {
    'o.status': 'shipped',              // filtr na orders
    'p.category': 'electronics',        // filtr na products
  },
  select: {
    customerName: 'c.name',
    productName:  'p.name',
    total:        'o.total',
  },
}
```

Pipeline vypadá takto:

```text
  Spoj všechny zdroje → Filtr (where) → Select → OrderBy → Limit
```

### Filtrování s operátory

Všechny operátory filtrů z [kapitoly 5.3](../05-odvozene-pohledy-zaklady/03-filtrovani-a-vyber.md) fungují se spojeními:

```typescript
where: {
  'o.total': { $gt: 100 },
  'c.country': { $in: ['CZ', 'SK', 'DE'] },
  'p.category': { $neq: 'discontinued' },
}
```

## OrderBy a limit se spojeními

Jak `orderBy`, tak `limit` fungují stejně jako u pohledů jednoho zdroje — operují nad **výstupními** položkami z `select`:

```typescript
{
  from: { i: 'invoices', c: 'customers' },
  join: { 'i.customerId': 'c.id' },
  select: {
    invoiceId: 'i.id',
    total:     'i.total',
  },
  orderBy: [{ field: 'total', direction: 'desc' }],
  limit: 5,
  reactive: true,
}
```

U reaktivních spojení se `orderBy` a `limit` znovu aplikují po každé inkrementální aktualizaci. Pokud přibude nový záznam, který patří do top N, vytlačí nejmenší.

## Výkonnostní aspekty

### Inkrementální vs. plná materializace

Systém automaticky volí strategii materializace:

| Typ pohledu | Strategie | Chování |
|-------------|-----------|---------|
| Dva zdroje, bez groupBy | `incremental-join` | Aktualizuje pouze dotčené řádky |
| Dva zdroje s groupBy | `full` | Přepočítá celý pohled |
| Reference pohled-na-pohled | `full` | Přepočítá celý pohled |

Inkrementální spojení používají **hash index** na klíči spojení pro rychlé vyhledávání. Když je záznam vložen nebo aktualizován, systém potřebuje pouze vyhledat odpovídající protějšky — ne skenovat všechny záznamy.

### Tipy

- **Klíče spojení jsou indexovány** — systém automaticky buduje interní hash indexy na položkách klíče spojení
- **Filtrujte včas** — použijte `where` ke snížení počtu spojených řádků
- **Omezte výsledky** — použijte `limit` s `orderBy`, když potřebujete pouze top N
- **Preferujte dvouzdrojová spojení** — využívají optimalizovanou strategii `incremental-join`

## Kompletní příklad: Detail objednávek s produkty a zákazníky

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'multi-join-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('customers', {
    key: 'id',
    schema: {
      id:      { type: 'string', required: true },
      name:    { type: 'string', required: true },
      country: { type: 'string', required: true },
    },
  });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      category: { type: 'string', required: true },
      price:    { type: 'number', required: true },
    },
  });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:         { type: 'string', required: true },
      customerId: { type: 'string', required: true },
      productId:  { type: 'string', required: true },
      qty:        { type: 'number', required: true },
      status:     { type: 'string', required: true },
    },
  });

  const customers = store.bucket('customers');
  const products = store.bucket('products');
  const orders = store.bucket('orders');

  await customers.insert({ id: 'c1', name: 'Alice', country: 'CZ' });
  await customers.insert({ id: 'c2', name: 'Bob', country: 'DE' });

  await products.insert({ id: 'p1', name: 'Laptop', category: 'electronics', price: 1200 });
  await products.insert({ id: 'p2', name: 'Mouse', category: 'electronics', price: 30 });
  await products.insert({ id: 'p3', name: 'Desk', category: 'furniture', price: 450 });

  await orders.insert({ id: 'o1', customerId: 'c1', productId: 'p1', qty: 1, status: 'shipped' });
  await orders.insert({ id: 'o2', customerId: 'c1', productId: 'p2', qty: 3, status: 'shipped' });
  await orders.insert({ id: 'o3', customerId: 'c2', productId: 'p3', qty: 2, status: 'pending' });
  await orders.insert({ id: 'o4', customerId: 'c2', productId: 'p1', qty: 1, status: 'shipped' });

  // Trojcestné spojení: orders + customers + products
  // Filtrováno pouze na odeslané objednávky
  await logic.defineView({
    name: 'shippedOrderDetails',
    from: { o: 'orders', c: 'customers', p: 'products' },
    join: {
      'o.customerId': 'c.id',
      'o.productId':  'p.id',
    },
    where: { 'o.status': 'shipped' },
    select: {
      orderId:      'o.id',
      customerName: 'c.name',
      country:      'c.country',
      productName:  'p.name',
      qty:          'o.qty',
      unitPrice:    'p.price',
      lineTotal:    { $multiply: ['$o.qty', '$p.price'] },
    },
    orderBy: [{ field: 'lineTotal', direction: 'desc' }],
  });

  console.log('Shipped Order Details:');
  for (const row of logic.queryView('shippedOrderDetails')) {
    const r = row as any;
    console.log(`  ${r.orderId}: ${r.customerName} (${r.country}) — ${r.productName} x${r.qty} = $${r.lineTotal}`);
  }
  // Shipped Order Details:
  //   o1: Alice (CZ) — Laptop x1 = $1200
  //   o4: Bob (DE) — Laptop x1 = $1200
  //   o2: Alice (CZ) — Mouse x3 = $90

  // Dvouzdrojové spojení s limitem: top 2 objednávky
  await logic.defineView({
    name: 'topOrders',
    from: { o: 'orders', c: 'customers' },
    join: { 'o.customerId': 'c.id' },
    select: {
      orderId:      'o.id',
      customerName: 'c.name',
      qty:          'o.qty',
    },
    orderBy: [{ field: 'qty', direction: 'desc' }],
    limit: 2,
  });

  console.log('\nTop 2 Orders by Quantity:');
  for (const row of logic.queryView('topOrders')) {
    const r = row as any;
    console.log(`  ${r.orderId}: ${r.customerName} — qty ${r.qty}`);
  }
  // Top 2 Orders by Quantity:
  //   o2: Alice — qty 3
  //   o3: Bob — qty 2

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Mějme buckety `employees` (položky: `id`, `name`, `departmentId`), `departments` (položky: `id`, `label`) a `projects` (položky: `id`, `title`, `leadId`). Definujte pohled s názvem `projectLeads`, který:

1. Spojí všechny tři zdroje (projects → employees jako vedoucí → departments)
2. Zobrazí `projectTitle`, `leadName`, `department`
3. Řadí podle `department` vzestupně, poté `projectTitle` vzestupně

<details>
<summary>Řešení</summary>

```typescript
await logic.defineView({
  name: 'projectLeads',
  from: { pr: 'projects', e: 'employees', d: 'departments' },
  join: {
    'pr.leadId':       'e.id',
    'e.departmentId':  'd.id',
  },
  select: {
    projectTitle: 'pr.title',
    leadName:     'e.name',
    department:   'd.label',
  },
  orderBy: [
    { field: 'department' },
    { field: 'projectTitle' },
  ],
});
```

**Klíčové body:**

- Tři aliasy: `pr` pro projects, `e` pro employees, `d` pro departments
- Dvě podmínky spojení: projects → employees (podle `leadId`), employees → departments (podle `departmentId`)
- Řetězec spojení: projects → employees → departments
- `select` vybírá jednu položku z každého aliasu

</details>

## Shrnutí

- **Vícezdrojová spojení** propojují tři a více bucketů s více podmínkami `join`
- Zdroje se spojují sekvenčně — každý nový alias se připojuje k již spojeným aliasům
- **`where`** filtry se aplikují **po** spojení a mohou odkazovat na položky z jakéhokoli aliasu
- **`orderBy`** a **`limit`** se aplikují na konečný výstup, po spojení a filtrování
- Dvouzdrojová spojení bez groupBy využívají optimalizovanou strategii **`incremental-join`**
- Přidání groupBy nebo referencí na pohledy přepne na **`full`** materializaci
- Použijte `where`, `limit` a cílený `select` pro udržení zvládnutelných výsledkových sad

## API Reference

- [Odvozené pohledy](../../reference/derived-views.md) — `DerivedViewDefinition`, vícezdrojové `from`
- [View Compiler](../../reference/view-compiler.md) — Strategie a kompilace spojení

---

Další: [Reference pohled-na-pohled](./03-pohled-na-pohled.md)
