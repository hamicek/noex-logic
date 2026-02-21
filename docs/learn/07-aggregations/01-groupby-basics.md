# GroupBy Basics

Views so far have produced one output row per source record. But what if you need summaries — total sales per region, average order value per status, or count of users per department? That's where `groupBy` comes in. It partitions records into groups and lets you compute aggregate values over each group.

## What You'll Learn

- How `groupBy` partitions records into groups
- How group keys determine which records belong together
- Single-field and multi-field grouping
- How `select` works with grouped views
- The incremental aggregation pipeline

## The Concept

Without grouping, each source record produces one output row. With `groupBy`, all records that share the same group key are combined into a **single** output row:

```text
Source records:                         Grouped output:
┌────┬─────────┬───────┐               ┌─────────┬───────┐
│ id │ status  │ total │               │ status  │ total │
├────┼─────────┼───────┤               ├─────────┼───────┤
│ 1  │ paid    │  100  │  ─┐           │ paid    │  450  │ (sum of 100+200+150)
│ 2  │ paid    │  200  │   ├─ group ─► │         │       │
│ 4  │ paid    │  150  │  ─┘           │         │       │
│ 3  │ pending │   50  │  ── group ──► │ pending │   50  │ (sum of 50)
└────┴─────────┴───────┘               └─────────┴───────┘
```

## Single-Field GroupBy

The simplest form groups by one field:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    total: { $sum: 'o.total' },
  },
}
```

- **`groupBy: 'o.status'`** — partition records by `status` value
- **`status: 'o.status'`** — output the group key (taken from a representative record)
- **`total: { $sum: 'o.total' }`** — sum the `total` field across all records in the group

### Group Keys

The group key is the value of the `groupBy` field. Records with the same group key belong to the same group:

| Record | status (group key) | total |
|--------|-------------------|-------|
| Order 1 | `paid` | 100 |
| Order 2 | `paid` | 200 |
| Order 3 | `pending` | 50 |
| Order 4 | `paid` | 150 |

Groups: `paid` → [Order 1, 2, 4], `pending` → [Order 3]

Output: one row per unique group key.

## Multi-Field GroupBy

To group by a combination of fields, pass an array:

```typescript
{
  from: { o: 'orders' },
  groupBy: ['o.status', 'o.region'],
  select: {
    status: 'o.status',
    region: 'o.region',
    total:  { $sum: 'o.total' },
  },
}
```

With multi-field grouping, the group key is the **combination** of all listed fields. Records must match on **all** fields to belong to the same group:

| Record | status | region | total |
|--------|--------|--------|-------|
| Order 1 | paid | EU | 100 |
| Order 2 | paid | US | 200 |
| Order 3 | paid | EU | 50 |
| Order 4 | pending | EU | 75 |

Groups:
- `(paid, EU)` → [Order 1, 3]
- `(paid, US)` → [Order 2]
- `(pending, EU)` → [Order 4]

Output: one row per unique (status, region) combination.

## Select in Grouped Views

In a grouped view, `select` fields are either:

1. **Group key fields** — plain references to `groupBy` fields (taken from a representative record)
2. **Aggregate expressions** — operators like `$sum`, `$count` that compute over all records in the group

```typescript
select: {
  // Group key fields (plain references)
  status: 'o.status',          // ✓ — status is in groupBy
  region: 'o.region',          // ✓ — region is in groupBy

  // Aggregate expressions
  total:    { $sum: 'o.total' },    // ✓ — sum across group
  count:    { $count: '*' },        // ✓ — count records in group
  avgTotal: { $avg: 'o.total' },    // ✓ — average across group
}
```

## The Aggregation Pipeline

Grouping fits into the view pipeline after filtering and before ordering:

```text
  Source data (from buckets)
        │
        ▼
  ┌─────────────┐
  │    Join      │  (if multiple sources)
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Filter     │  where conditions applied BEFORE grouping
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   GroupBy    │  Partition into groups by key
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Select     │  Compute aggregates per group
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   OrderBy    │  Sort the grouped results
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Limit      │  Cap number of groups in output
  └─────────────┘
```

Key point: **`where` filters are applied BEFORE grouping**. Only records that pass the filter are included in groups.

## Incremental Aggregation

For single-source views with `groupBy`, the system uses the **`incremental-aggregate`** strategy. Instead of recomputing everything from scratch, it maintains aggregate state and updates it incrementally:

| Change | Behavior |
|--------|----------|
| Insert | Adds record to group, recomputes aggregate |
| Delete | Removes record from group, recomputes (or removes group if empty) |
| Update (non-groupBy field) | Recomputes aggregate for the group |
| Update (groupBy field) | Moves record from old group to new group |

This makes reactive aggregation views efficient even with frequent changes.

## Complete Example: Order Statistics

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'groupby-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:     { type: 'string', required: true },
      status: { type: 'string', required: true },
      total:  { type: 'number', required: true },
      region: { type: 'string', required: true },
    },
  });

  const orders = store.bucket('orders');
  await orders.insert({ id: '1', status: 'paid', total: 100, region: 'EU' });
  await orders.insert({ id: '2', status: 'paid', total: 200, region: 'US' });
  await orders.insert({ id: '3', status: 'pending', total: 50, region: 'EU' });
  await orders.insert({ id: '4', status: 'paid', total: 150, region: 'EU' });

  // Single-field groupBy: totals by status
  await logic.defineView({
    name: 'statusTotals',
    from: { o: 'orders' },
    groupBy: 'o.status',
    select: {
      status: 'o.status',
      total:  { $sum: 'o.total' },
      count:  { $count: '*' },
    },
    reactive: true,
  });

  console.log('Totals by Status:');
  for (const row of logic.queryView('statusTotals')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count} orders)`);
  }
  // Totals by Status:
  //   paid: $450 (3 orders)
  //   pending: $50 (1 orders)

  // Multi-field groupBy: totals by status AND region
  await logic.defineView({
    name: 'regionalTotals',
    from: { o: 'orders' },
    groupBy: ['o.status', 'o.region'],
    select: {
      status: 'o.status',
      region: 'o.region',
      total:  { $sum: 'o.total' },
    },
    reactive: true,
  });

  console.log('\nTotals by Status + Region:');
  for (const row of logic.queryView('regionalTotals')) {
    const r = row as any;
    console.log(`  ${r.status}/${r.region}: $${r.total}`);
  }
  // Totals by Status + Region:
  //   paid/EU: $250
  //   paid/US: $200
  //   pending/EU: $50

  // Reactive update: add a new order
  await orders.insert({ id: '5', status: 'pending', total: 75, region: 'US' });
  await logic.settle();

  console.log('\nAfter new pending order:');
  for (const row of logic.queryView('statusTotals')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count} orders)`);
  }
  // After new pending order:
  //   paid: $450 (3 orders)
  //   pending: $125 (2 orders)

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Given a `transactions` bucket with fields `id`, `category` (string), and `amount` (number), define two views:

1. **`categoryTotals`** — group by `category`, show `category`, `total` (sum), and `count`
2. **`regionalBreakdown`** — if transactions also have a `region` field, group by both `category` and `region`, show all three fields plus `total`

<details>
<summary>Solution</summary>

```typescript
await logic.defineView({
  name: 'categoryTotals',
  from: { t: 'transactions' },
  groupBy: 't.category',
  select: {
    category: 't.category',
    total: { $sum: 't.amount' },
    count: { $count: '*' },
  },
});

await logic.defineView({
  name: 'regionalBreakdown',
  from: { t: 'transactions' },
  groupBy: ['t.category', 't.region'],
  select: {
    category: 't.category',
    region: 't.region',
    total: { $sum: 't.amount' },
  },
});
```

**Key points:**

- Single-field groupBy uses a string: `'t.category'`
- Multi-field groupBy uses an array: `['t.category', 't.region']`
- Group key fields appear as plain references in `select`
- Aggregate operators (`$sum`, `$count`) compute over records in each group

</details>

## Summary

- **`groupBy`** partitions records into groups by one or more fields
- Single-field: `groupBy: 'o.status'` — one row per unique status
- Multi-field: `groupBy: ['o.status', 'o.region']` — one row per unique (status, region) combination
- **`select`** in grouped views contains **group key fields** (plain references) and **aggregate expressions**
- **`where`** filters are applied **before** grouping — only matching records enter groups
- **`orderBy`** and **`limit`** are applied **after** grouping — they sort and cap the group results
- Single-source aggregation uses the **`incremental-aggregate`** strategy for efficient reactive updates
- Changes to groupBy fields **move** records between groups automatically

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition`, `groupBy`
- [Operators](../../reference/operators.md) — Aggregate operators (`$sum`, `$avg`, `$min`, `$max`, `$count`)

---

Next: [Aggregate Operators](./02-aggregate-operators.md)
