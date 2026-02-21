# Join Basics

Single-source views are great for filtering and reshaping data from one bucket. But real applications store data across multiple buckets — customers in one, invoices in another. Joins let you combine records from multiple sources based on matching fields, producing a unified view.

## What You'll Learn

- How to define a view with multiple sources in `from`
- How `join` conditions connect records across buckets
- How to select fields from multiple aliases
- How incremental joins keep results up to date
- What happens when records don't match (inner join semantics)

## The Problem

You have an `invoices` bucket and a `customers` bucket. You need a view that shows each invoice alongside the customer's name. Without joins:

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

This is imperative, error-prone, and doesn't update when data changes. Joins solve this declaratively.

## Multi-Source `from`

To join two buckets, list them both in `from` with separate aliases:

```typescript
from: { i: 'invoices', c: 'customers' }
//       ^                ^
//     alias i           alias c
```

Each alias maps to a bucket name. All field references in `join`, `where`, and `select` use the `alias.field` format.

## Join Conditions

The `join` field specifies how records from different sources connect. It maps a field from one alias to a field from another:

```typescript
join: { 'i.customerId': 'c.id' }
//       ^^^^^^^^^^^^^^   ^^^^
//       left alias.field  right alias.field
```

This is an **equi-join** — it matches records where `invoices.customerId === customers.id`. Only records with matching values appear in the results. This is equivalent to an SQL `INNER JOIN`.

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

## Cross-Alias Select

In a joined view, `select` can reference fields from **any** alias:

```typescript
select: {
  invoiceId:    'i.id',      // from invoices
  customerName: 'c.name',    // from customers
  total:        'i.total',   // from invoices
}
```

You can also use expressions that combine fields from different sources:

```typescript
select: {
  invoiceId: 'i.id',
  label: { $concat: ['$c.name', ' — $', '$i.total'] },
  // "Alice — $100"
}
```

## Inner Join Semantics

Joins in noex-logic are **inner joins**: only records with matching partners appear in the results.

```typescript
// Invoice i4 has customerId 'c99' — no such customer exists
await invoices.insert({ id: 'i4', customerId: 'c99', total: 50 });

// i4 does NOT appear in the joined view — no match for c99
```

When the missing partner is later added, the row appears automatically (if the view is reactive):

```typescript
await customers.insert({ id: 'c99', name: 'Charlie' });
// Now i4 appears: { invoiceId: 'i4', customerName: 'Charlie', total: 50 }
```

## Incremental Updates

When `reactive: true` is set, joined views update incrementally:

| Change | Effect |
|--------|--------|
| Insert into left table | New joined rows (if matching partner exists) |
| Insert into right table | New joined rows for all matching left records |
| Delete from left table | Removes corresponding joined rows |
| Delete from right table | Removes **all** joined rows referencing that record |
| Update non-join field | Updates output values in existing joined rows |
| Update join key field | Moves row to match new partner (or removes if no match) |

## Complete Example: Invoice Details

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

  // Join invoices with customers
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

  // Add a new invoice — view updates automatically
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

## Exercise

Given a `products` bucket (fields: `id`, `name`, `price`) and a `categories` bucket (fields: `id`, `label`), where products have a `categoryId` field:

1. Define a view called `productCatalog` that joins products with categories
2. Show `name`, `categoryLabel` (from categories), and `price`
3. Sort by `categoryLabel` ascending, then `price` descending

<details>
<summary>Solution</summary>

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

**Key points:**

- The alias `cat` is used for `categories` to keep it short
- `join` connects `p.categoryId` to `cat.id`
- `select` pulls fields from both aliases
- Multi-field `orderBy`: primary sort by category, secondary by price descending

</details>

## Summary

- **Multi-source `from`** lists multiple buckets with aliases: `{ i: 'invoices', c: 'customers' }`
- **`join`** specifies equi-join conditions: `{ 'i.customerId': 'c.id' }`
- Joins are **inner joins** — only records with matching partners appear
- **`select`** can reference fields from any alias in the join
- Expressions in `select` can combine data from multiple sources
- With **`reactive: true`**, joins update incrementally on insert, update, and delete
- Inserting a missing join partner **adds** previously unmatched rows
- Deleting a join partner **removes all** rows referencing it

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition`, `join`
- [View Compiler](../../reference/view-compiler.md) — Join compilation and strategies

---

Next: [Multi-Source Queries](./02-multi-source-queries.md)
