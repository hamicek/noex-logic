# Multi-Source Queries

A two-table join covers many use cases, but real applications often need data from three or more sources — orders joined with customers AND products, or journal entries joined with accounts AND cost centers. This chapter covers multi-source joins, post-join filtering, and performance considerations.

## What You'll Learn

- How to join three or more sources
- How join conditions connect new sources to existing ones
- How `where` filters work with joined data
- How `orderBy` and `limit` interact with joins
- Performance considerations for multi-source views

## Three-Way Joins

To join three sources, list all three in `from` and provide join conditions for each:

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

### How Multi-Source Joins Work

The system processes sources sequentially. The first alias in `from` becomes the left input, and each subsequent alias is joined to the accumulated result:

```text
Step 1: Start with orders (alias o)
        ┌──────────────────────┐
        │     orders (o)       │
        └──────────┬───────────┘
                   │
Step 2: Join customers (alias c) on o.customerId = c.id
        ┌──────────┴───────────┐
        │   orders × customers │
        └──────────┬───────────┘
                   │
Step 3: Join products (alias p) on o.productId = p.id
        ┌──────────┴───────────┐
        │  o × c × products    │
        └──────────────────────┘
```

Each new source must have at least one join condition connecting it to an already-joined alias. If a source has no join conditions matching existing aliases, it produces a **cross join** (Cartesian product) — usually not what you want.

## Post-Join Filtering

The `where` clause is applied **after** joining. This means you can filter on fields from any alias:

```typescript
{
  from: { o: 'orders', c: 'customers', p: 'products' },
  join: {
    'o.customerId': 'c.id',
    'o.productId':  'p.id',
  },
  where: {
    'o.status': 'shipped',              // filter on orders
    'p.category': 'electronics',        // filter on products
  },
  select: {
    customerName: 'c.name',
    productName:  'p.name',
    total:        'o.total',
  },
}
```

The pipeline is:

```text
  Join all sources → Filter (where) → Select → OrderBy → Limit
```

### Filtering with Operators

All filter operators from [Chapter 5.3](../05-derived-views-basics/03-filtering-and-selecting.md) work with joins:

```typescript
where: {
  'o.total': { $gt: 100 },
  'c.country': { $in: ['CZ', 'SK', 'DE'] },
  'p.category': { $neq: 'discontinued' },
}
```

## OrderBy and Limit with Joins

Both `orderBy` and `limit` work the same way as with single-source views — they operate on the **output** fields from `select`:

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

With reactive joins, `orderBy` and `limit` are re-applied after every incremental update. If a new record arrives that belongs in the top N, it pushes out the smallest.

## Performance Considerations

### Incremental vs. Full Materialization

The system automatically selects a materialization strategy:

| View type | Strategy | Behavior |
|-----------|----------|----------|
| Two sources, no groupBy | `incremental-join` | Updates only affected rows |
| Two sources with groupBy | `full` | Recomputes entire view |
| View-to-view reference | `full` | Recomputes entire view |

Incremental joins use a **hash index** on the join key for fast lookups. When a record is inserted or updated, the system only needs to look up matching partners — not scan all records.

### Tips

- **Keep join keys indexed** — the system builds internal hash indexes on join key fields automatically
- **Filter early** — use `where` to reduce the number of joined rows
- **Limit results** — use `limit` with `orderBy` when you only need the top N
- **Prefer two-source joins** — they use the optimized `incremental-join` strategy

## Complete Example: Order Details with Products and Customers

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

  // Three-way join: orders + customers + products
  // Filtered to shipped orders only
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

  // Two-source join with limit: top 2 invoices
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

## Exercise

Given buckets `employees` (fields: `id`, `name`, `departmentId`), `departments` (fields: `id`, `label`), and `projects` (fields: `id`, `title`, `leadId`), define a view called `projectLeads` that:

1. Joins all three sources (projects → employees as lead → departments)
2. Shows `projectTitle`, `leadName`, `department`
3. Sorts by `department` ascending, then `projectTitle` ascending

<details>
<summary>Solution</summary>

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

**Key points:**

- Three aliases: `pr` for projects, `e` for employees, `d` for departments
- Two join conditions: projects → employees (by `leadId`), employees → departments (by `departmentId`)
- The join chain flows: projects → employees → departments
- `select` picks one field from each alias

</details>

## Summary

- **Multi-source joins** connect three or more buckets with multiple `join` conditions
- Sources are joined sequentially — each new alias connects to already-joined aliases
- **`where`** filters are applied **after** joining, and can reference fields from any alias
- **`orderBy`** and **`limit`** apply to the final output, after join and filter
- Two-source joins without groupBy use the optimized **`incremental-join`** strategy
- Adding groupBy or view references falls back to **`full`** materialization
- Use `where`, `limit`, and targeted `select` to keep result sets manageable

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition`, multi-source `from`
- [View Compiler](../../reference/view-compiler.md) — Join strategies and compilation

---

Next: [View-to-View References](./03-view-to-view.md)
