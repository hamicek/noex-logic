# Aggregate Operators

The previous chapter introduced `groupBy` and briefly used `$sum` and `$count`. This chapter covers all five aggregate operators in detail — their syntax, behavior, edge cases, and practical examples.

## What You'll Learn

- All five aggregate operators: `$sum`, `$avg`, `$min`, `$max`, `$count`
- How each operator handles edge cases (empty groups, null values)
- How to combine multiple aggregates in one view
- How aggregates update incrementally on insert, update, and delete

## Operator Reference

| Operator | Syntax | Returns | Empty group |
|----------|--------|---------|-------------|
| `$sum` | `{ $sum: 'alias.field' }` | Sum of all values | `0` |
| `$avg` | `{ $avg: 'alias.field' }` | Arithmetic mean | `0` |
| `$min` | `{ $min: 'alias.field' }` | Smallest value | `undefined` |
| `$max` | `{ $max: 'alias.field' }` | Largest value | `undefined` |
| `$count` | `{ $count: '*' }` | Number of records | `0` |

All aggregate operators take a field reference in `alias.field` format (without `$` prefix), except `$count` which takes `'*'` to count all records.

## $sum

Computes the sum of a numeric field across all records in the group:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    totalRevenue: { $sum: 'o.total' },
  },
}
```

**Behavior:**

- Sums numeric values across the group
- Inserts increase the sum, deletes decrease it
- Updates to the aggregated field recompute the sum

```
Group "paid": [100, 200, 150] → totalRevenue: 450
Insert 50    → [100, 200, 150, 50] → totalRevenue: 500
Delete 200   → [100, 150, 50] → totalRevenue: 300
Update 100→300 → [300, 150, 50] → totalRevenue: 500
```

## $count

Counts the number of records in the group:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    orderCount: { $count: '*' },
  },
}
```

**Syntax:**

- `{ $count: '*' }` — counts all records in the group

**Behavior:**

- Insert: count increases by 1
- Delete: count decreases by 1 (group removed if count reaches 0)

## $avg

Computes the arithmetic mean of a numeric field:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    averageTotal: { $avg: 'o.total' },
  },
}
```

**Behavior:**

- `$avg` = sum / count for the group
- Recomputed on every change (insert, delete, update)

```
Group "paid": [100, 300] → averageTotal: 200
Insert 200   → [100, 300, 200] → averageTotal: 200
```

## $min / $max

Find the minimum or maximum value in the group:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    cheapest:    { $min: 'o.total' },
    mostExpensive: { $max: 'o.total' },
  },
}
```

**Behavior:**

- Return the smallest/largest value in the group
- When the current min/max record is **deleted**, the system recomputes by scanning remaining records
- When a new record is inserted, the system checks if it's a new min/max

```
Group "paid": [100, 300, 200]
  → cheapest: 100, mostExpensive: 300

Delete 100 (the min):
  → cheapest: 200, mostExpensive: 300  (recomputed)

Delete 300 (the max):
  → cheapest: 200, mostExpensive: 200  (recomputed)
```

## Combining Multiple Aggregates

You can use multiple aggregate operators in the same `select`:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status:   'o.status',
    total:    { $sum: 'o.total' },
    count:    { $count: '*' },
    avg:      { $avg: 'o.total' },
    min:      { $min: 'o.total' },
    max:      { $max: 'o.total' },
  },
}
```

Each aggregate is computed independently over the same group of records.

## Complete Example: Order Analytics

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'aggregate-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:     { type: 'string', required: true },
      status: { type: 'string', required: true },
      total:  { type: 'number', required: true },
    },
  });

  const orders = store.bucket('orders');
  await orders.insert({ id: '1', status: 'paid', total: 100 });
  await orders.insert({ id: '2', status: 'paid', total: 300 });
  await orders.insert({ id: '3', status: 'paid', total: 200 });
  await orders.insert({ id: '4', status: 'pending', total: 50 });
  await orders.insert({ id: '5', status: 'pending', total: 75 });

  // Full statistics per status
  await logic.defineView({
    name: 'orderStats',
    from: { o: 'orders' },
    groupBy: 'o.status',
    select: {
      status: 'o.status',
      count:  { $count: '*' },
      total:  { $sum: 'o.total' },
      avg:    { $avg: 'o.total' },
      min:    { $min: 'o.total' },
      max:    { $max: 'o.total' },
    },
    reactive: true,
  });

  console.log('Order Statistics:');
  for (const row of logic.queryView('orderStats')) {
    const r = row as any;
    console.log(`  ${r.status}:`);
    console.log(`    count: ${r.count}, total: $${r.total}`);
    console.log(`    avg: $${r.avg}, min: $${r.min}, max: $${r.max}`);
  }
  // Order Statistics:
  //   paid:
  //     count: 3, total: $600
  //     avg: $200, min: $100, max: $300
  //   pending:
  //     count: 2, total: $125
  //     avg: $62.5, min: $50, max: $75

  // Delete the minimum paid order
  await orders.delete('1');
  await logic.settle();

  console.log('\nAfter deleting order 1 (paid, $100):');
  const paidRow = logic.queryView('orderStats').find((r: any) => r.status === 'paid') as any;
  console.log(`  paid: count=${paidRow.count}, total=$${paidRow.total}, min=$${paidRow.min}, max=$${paidRow.max}`);
  // After deleting order 1 (paid, $100):
  //   paid: count=2, total=$500, min=$200, max=$300

  // Update an aggregated field
  await orders.update('2', { total: 500 });
  await logic.settle();

  console.log('\nAfter updating order 2 total to $500:');
  const updated = logic.queryView('orderStats').find((r: any) => r.status === 'paid') as any;
  console.log(`  paid: count=${updated.count}, total=$${updated.total}, avg=$${updated.avg}`);
  // After updating order 2 total to $500:
  //   paid: count=2, total=$700, avg=$350

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Given a `products` bucket with fields `id`, `category` (string), `price` (number), and `rating` (number), define a view called `categoryInsights` that groups by `category` and shows:

1. `category` — the group key
2. `productCount` — number of products
3. `avgPrice` — average price
4. `cheapest` — minimum price
5. `bestRating` — maximum rating

<details>
<summary>Solution</summary>

```typescript
await logic.defineView({
  name: 'categoryInsights',
  from: { p: 'products' },
  groupBy: 'p.category',
  select: {
    category:     'p.category',
    productCount: { $count: '*' },
    avgPrice:     { $avg: 'p.price' },
    cheapest:     { $min: 'p.price' },
    bestRating:   { $max: 'p.rating' },
  },
});
```

**Key points:**

- You can aggregate different fields in the same view: `$avg` on `price`, `$min` on `price`, `$max` on `rating`
- `$count: '*'` counts all records, regardless of which field
- Each aggregate operates independently over the group's records

</details>

## Summary

- **`$sum`** adds up numeric values across the group (empty → 0)
- **`$count`** counts records in the group using `{ $count: '*' }` (empty → 0)
- **`$avg`** computes the arithmetic mean (empty → 0)
- **`$min`** / **`$max`** find extremes (empty → `undefined`)
- You can combine **multiple aggregates** in one `select` — each computed independently
- All aggregates update **incrementally**: inserts, deletes, and updates adjust the aggregate without full recomputation
- Deleting the current min/max triggers a **full rescan** of the group to find the new extreme

## API Reference

- [Operators](../../reference/operators.md) — `$sum`, `$avg`, `$min`, `$max`, `$count`
- [Derived Views](../../reference/derived-views.md) — `groupBy` and aggregate expressions in `select`

---

Next: [Complex Aggregations](./03-complex-aggregations.md)
