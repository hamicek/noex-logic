# Pohledy jednoho zdroje

Nejjednodušší odvozené pohledy pracují s jedním bucketem. Zvolíte, které záznamy zahrnout, které položky zobrazit a volitelně je přejmenovat. Tato kapitola pokrývá mechaniku: aliasy, výběr položek, prosté reference vs. výrazy v `select` a praktické vzory pro pohledy jednoho zdroje.

## Co se naučíte

- Jak aliasy fungují ve `from` a proč existují
- Jak `select` mapuje výstupní položky na zdrojová data
- Rozdíl mezi prostými referencemi a výrazy v `select`
- Jak přejmenovávat a přetvářet výstupní záznamy
- Běžné vzory pro pohledy jednoho zdroje

## Aliasy

Každý bucket ve `from` dostane **alias** — krátký název, který si zvolíte:

```typescript
from: { o: 'orders' }
//       ^     ^
//     alias  název bucketu
```

Alias se používá všude v definici pohledu k odkazování na položky:

```typescript
{
  from: { o: 'orders' },
  where: { 'o.status': 'shipped' },    // alias.field
  select: {
    orderId: 'o.id',                    // alias.field
    customer: 'o.customerName',         // alias.field
    total: 'o.total',                   // alias.field
  },
}
```

### Proč aliasy?

U pohledů jednoho zdroje se aliasy mohou zdát jako zbytečný ceremoniál. Ale mají svůj účel:

1. **Konzistence** — stejný formát `alias.field` funguje pro pohledy jednoho i více zdrojů
2. **Disambiguace** — při spojení více bucketů aliasy rozlišují, z kterého bucketu položka pochází
3. **Stručnost** — můžete používat krátké aliasy jako `o`, `c`, `p` místo plných názvů bucketů

Jako alias můžete použít jakýkoli řetězec. Běžné konvence:

| Bucket | Typický alias |
|--------|---------------|
| `orders` | `o` |
| `customers` | `c` |
| `products` | `p` |
| `invoices` | `i` |

## Select: Prosté reference

Položka `select` mapuje názvy výstupních položek na zdrojové hodnoty. Nejjednodušší formou je **prostá reference** — řetězec ve formátu `alias.field` (bez prefixu `$`):

```typescript
select: {
  orderId: 'o.id',           // výstupní položka 'orderId' ← zdrojová položka o.id
  customer: 'o.customerName', // výstupní položka 'customer' ← zdrojová položka o.customerName
  amount: 'o.total',          // výstupní položka 'amount' ← zdrojová položka o.total
}
```

Prosté reference jednoduše kopírují hodnotu ze zdrojového záznamu do výstupu. Položky můžete přejmenovat použitím jiného názvu výstupní položky:

```typescript
// Zdrojový záznam: { id: 'o1', customerName: 'Alice', total: 350 }
// Výstupní záznam: { orderId: 'o1', customer: 'Alice', amount: 350 }
```

### Explicitně vyjmenujte všechny potřebné položky

Na rozdíl od SQL `SELECT *` musíte explicitně uvést každou výstupní položku. Ve výsledcích se objeví pouze položky uvedené v `select`:

```typescript
// Zdroj má: id, customer, status, total, createdAt, note
// Pohled zobrazuje pouze id a total:
select: {
  id: 'o.id',
  total: 'o.total',
}
// Výstup: { id: 'o1', total: 350 }  — žádné customer, status, createdAt ani note
```

## Select: Výrazy

Pro vypočítané výstupní položky použijte **výraz** místo prosté reference. Jakákoli hodnota začínající `$` nebo jakýkoli objekt je považován za výraz:

```typescript
select: {
  // Prostá reference (bez $) — pouze kopíruje hodnotu
  name: 'o.name',

  // Reference na položku začínající $ — vyhodnocena jako výraz
  price: '$o.price',

  // Objekt výrazu — vyhodnocen evaluátorem výrazů
  priceWithTax: { $multiply: ['$o.price', 1.21] },

  // Zřetězení řetězců
  label: { $concat: ['Order #', '$o.id', ': ', '$o.customerName'] },
}
```

Rozdíl:

| Hodnota v select | Typ | Chování |
|-----------------|-----|---------|
| `'o.price'` | Prostá reference | Kopíruje `record.price` z aliasu `o` |
| `'$o.price'` | Výraz (reference na položku) | Vyhodnotí `$o.price` jako výraz — stejný výsledek, ale projde evaluátorem |
| `{ $multiply: ['$o.price', 1.21] }` | Výraz (operátor) | Vypočítá `price * 1.21` |

Pro jednoduché kopírování položek preferujte prosté reference — jsou rychlejší. Výrazy použijte, když potřebujete výpočet.

### Kontext výrazů

Uvnitř výrazů reference na položky používají formát `$alias.field`:

```typescript
// Kontext pro výrazy v pohledu jednoho zdroje:
// {
//   record: {
//     o: { id: 'o1', price: 100, qty: 5 }
//   }
// }

select: {
  lineTotal: { $multiply: ['$o.price', '$o.qty'] },
  //                        ^^^^^^^^^   ^^^^^^^
  //                        formát $alias.field
}
```

## Přejmenování a přetváření

Pohledy jsou přirozený způsob, jak **přetvořit** data pro konkrétní případy použití:

```typescript
// Interní struktura záznamu (detailní, s mnoha položkami)
// { id: 'o1', customerName: 'Alice Smith', customerEmail: 'alice@example.com',
//   status: 'shipped', total: 350.50, taxAmount: 73.61, createdAt: '2024-01-15', ... }

// Pohled pro veřejné API (čistý, minimální)
await logic.defineView({
  name: 'publicOrders',
  from: { o: 'orders' },
  select: {
    id: 'o.id',
    customer: 'o.customerName',     // přejmenováno
    total: 'o.total',
    status: 'o.status',
  },
});

// Pohled pro administraci (zahrnuje daňové detaily)
await logic.defineView({
  name: 'adminOrders',
  from: { o: 'orders' },
  select: {
    id: 'o.id',
    customer: 'o.customerName',
    email: 'o.customerEmail',
    total: 'o.total',
    tax: 'o.taxAmount',
    net: { $subtract: ['$o.total', '$o.taxAmount'] },  // vypočítáno
    date: 'o.createdAt',
  },
});
```

Stejný zdrojový bucket, různé tvary pro různé spotřebitele.

## Kompletní příklad: Pohledy na produkty

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'single-source-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      category: { type: 'string', required: true },
      price:    { type: 'number', required: true },
      cost:     { type: 'number', required: true },
      inStock:  { type: 'boolean', required: true },
    },
  });

  const products = store.bucket('products');
  await products.insert({ id: 'p1', name: 'Laptop',  category: 'electronics', price: 1200, cost: 800, inStock: true });
  await products.insert({ id: 'p2', name: 'Mouse',   category: 'electronics', price: 30,   cost: 10,  inStock: true });
  await products.insert({ id: 'p3', name: 'Desk',    category: 'furniture',   price: 450,  cost: 250, inStock: false });
  await products.insert({ id: 'p4', name: 'Monitor', category: 'electronics', price: 600,  cost: 350, inStock: true });
  await products.insert({ id: 'p5', name: 'Chair',   category: 'furniture',   price: 300,  cost: 150, inStock: true });

  // Pohled 1: Katalogový pohled — pouze název a cena pro dostupné produkty
  await logic.defineView({
    name: 'catalog',
    from: { p: 'products' },
    where: { 'p.inStock': true },
    select: {
      name: 'p.name',
      price: 'p.price',
    },
    orderBy: [{ field: 'price', direction: 'asc' }],
  });

  // Pohled 2: Analýza marží — zahrnuje vypočítanou ziskovou marži
  await logic.defineView({
    name: 'marginAnalysis',
    from: { p: 'products' },
    select: {
      name: 'p.name',
      price: 'p.price',
      cost: 'p.cost',
      profit: { $subtract: ['$p.price', '$p.cost'] },
      marginPercent: {
        $round: [
          { $multiply: [
            { $divide: [{ $subtract: ['$p.price', '$p.cost'] }, '$p.price'] },
            100,
          ]},
          1,
        ],
      },
    },
    orderBy: [{ field: 'marginPercent', direction: 'desc' }],
  });

  console.log('Catalog (available products):');
  for (const item of logic.queryView('catalog')) {
    console.log(`  ${(item as any).name}: $${(item as any).price}`);
  }
  // Catalog (available products):
  //   Mouse: $30
  //   Chair: $300
  //   Monitor: $600
  //   Laptop: $1200

  console.log('\nMargin Analysis:');
  for (const item of logic.queryView('marginAnalysis')) {
    const i = item as any;
    console.log(`  ${i.name}: profit $${i.profit} (${i.marginPercent}%)`);
  }
  // Margin Analysis:
  //   Mouse: profit $20 (66.7%)
  //   Laptop: profit $400 (33.3%)
  //   Chair: profit $150 (50%)
  //   Desk: profit $200 (44.4%)
  //   Monitor: profit $250 (41.7%)

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Máte bucket `employees` s položkami: `id`, `name`, `department`, `salary` a `startDate`. Vytvořte pohled s názvem `payroll`, který:

1. Zobrazí všechny zaměstnance
2. Vystupuje `name`, `department`, `salary` a vypočítanou položku `monthlyPay` (salary / 12, zaokrouhleno na 2 desetinná místa)
3. Řadí podle `monthlyPay` sestupně

Napište volání `defineView()`.

<details>
<summary>Řešení</summary>

```typescript
await logic.defineView({
  name: 'payroll',
  from: { e: 'employees' },
  select: {
    name: 'e.name',
    department: 'e.department',
    salary: 'e.salary',
    monthlyPay: { $round: [{ $divide: ['$e.salary', 12] }, 2] },
  },
  orderBy: [{ field: 'monthlyPay', direction: 'desc' }],
});
```

**Klíčové body:**

- Žádné `where` není potřeba — zahrnuti jsou všichni zaměstnanci
- `monthlyPay` používá výraz: `$round[$divide[$e.salary, 12], 2]`
- `orderBy` používá název výstupní položky `monthlyPay`
- Pro zaměstnance s platem 72000 by `monthlyPay` bylo 6000

</details>

## Shrnutí

- **Aliasy** ve `from` dávají zdrojovým bucketům krátké názvy — používají se jako `alias.field` v celé definici
- **Prosté reference** v `select` (jako `'o.id'`) kopírují hodnotu přímo ze zdrojového záznamu
- **Výrazy** v `select` (jako `{ $multiply: ['$o.price', 1.21] }`) jsou vyhodnoceny evaluátorem výrazů s použitím formátu `$alias.field` pro reference na položky
- Pohledy zahrnují pouze položky uvedené v `select` — neexistuje žádné "select all"
- Použijte pohledy k **přetváření** dat pro různé spotřebitele — stejný bucket, různé výstupní struktury
- `orderBy` odkazuje na **výstupní** názvy položek (z `select`), ne na názvy zdrojových položek

## API Reference

- [Odvozené pohledy](../../reference/derived-views.md) — `defineView()`, `DerivedViewDefinition`

---

Další: [Filtrování a výběr](./03-filtrovani-a-vyber.md)
