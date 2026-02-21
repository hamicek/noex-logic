# Complex Aggregations

Individual aggregate operators are powerful, but real analytics often need more: combining joins with groupBy, nesting expressions inside aggregates, filtering before grouping, and limiting output to the top N groups. This chapter puts it all together.

## What You'll Learn

- How to combine joins with `groupBy` for cross-bucket aggregation
- How to nest expressions inside aggregate `select` fields
- How `where` interacts with `groupBy` (pre-group filtering)
- How `orderBy` and `limit` work with aggregated results
- Practical patterns for analytical views

## Joins + GroupBy

A common pattern: join two sources and then aggregate. For example, summing journal entries grouped by account, with account names from a separate bucket:

```typescript
{
  from: { je: 'journal_entries', a: 'accounts' },
  join: { 'je.accountId': 'a.id' },
  groupBy: 'je.accountId',
  select: {
    accountName: 'a.name',
    totalDebit:  { $sum: 'je.debit' },
    totalCredit: { $sum: 'je.credit' },
  },
}
```

The pipeline: **join** first, then **group** the joined rows, then **select** with aggregates.

```text
  journal_entries × accounts (join)
           │
           ▼
  ┌──────────────────────────────────────┐
  │ je.id │ je.accountId │ a.name       │
  │  e1   │     a1       │ Cash         │
  │  e2   │     a1       │ Cash         │
  │  e3   │     a2       │ Revenue      │
  └───────┴──────────────┴──────────────┘
           │
      groupBy: 'je.accountId'
           │
           ▼
  ┌────────────────────────────────────────┐
  │ accountName │ totalDebit │ totalCredit │
  │ Cash        │    300     │     50      │
  │ Revenue     │      0     │    250      │
  └────────────────────────────────────────┘
```

In the `select`, you can reference fields from any alias: `a.name` comes from the joined `accounts` data (taken from a representative row in the group), while `$sum` aggregates over all rows in the group.

## Nested Expressions in Aggregates

You can nest aggregate operators inside other expressions to compute derived values:

```typescript
select: {
  accountId: 'je.accountId',
  balance: {
    $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }],
  },
}
```

This computes `SUM(debit) - SUM(credit)` for each group — a balance calculation.

More examples:

```typescript
// Average with rounding
avgPrice: {
  $round: [{ $avg: 'o.price' }, 2],
}

// Percentage: count of group / total (using a constant)
// (requires knowing the total upfront or computing in a separate view)

// Combined: profit margin per category
profitMargin: {
  $round: [
    { $multiply: [
      { $divide: [
        { $subtract: [{ $sum: 'p.revenue' }, { $sum: 'p.cost' }] },
        { $sum: 'p.revenue' },
      ]},
      100,
    ]},
    1,
  ],
}
```

## Pre-Group Filtering with Where

The `where` clause filters records **before** they enter groups. Only records that pass the filter contribute to aggregates:

```typescript
{
  from: { o: 'orders' },
  where: { 'o.region': 'EU' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    total:  { $sum: 'o.total' },
  },
}
```

```text
All orders:
  [EU, paid, 100] [US, paid, 200] [EU, paid, 300] [US, pending, 150] [EU, pending, 50]
                       │                                  │
  where: 'o.region': 'EU'  ←── filters out US orders
                       │
  Filtered:
  [EU, paid, 100] [EU, paid, 300] [EU, pending, 50]
                       │
  groupBy: 'o.status'
                       │
  Result:
    paid: $400 (100 + 300)
    pending: $50
```

Non-EU orders are excluded before grouping — they don't affect the sums.

## OrderBy + Limit on Aggregated Views

After aggregation produces group rows, `orderBy` sorts them and `limit` caps the count:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    total:  { $sum: 'o.total' },
  },
  orderBy: [{ field: 'total', direction: 'desc' }],
  limit: 2,
}
```

This gives you the **top 2 groups by total** — a "top N" pattern that's useful for dashboards.

With `reactive: true`, the ordering and limit are re-applied after every change. If a group's aggregate value changes and it moves into (or out of) the top N, the results update automatically.

## Strategy Selection

The materialization strategy depends on the view's complexity:

| Configuration | Strategy |
|--------------|----------|
| Single source + groupBy | `incremental-aggregate` |
| Multiple sources + groupBy | `full` |
| View reference + groupBy | `full` |

Multi-source aggregation views use `full` materialization, meaning they recompute all results when any source changes. For frequently-changing large datasets, consider whether you really need the join or if you can pre-compute the needed data.

## Complete Example: Financial Report

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'complex-agg-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('accounts', {
    key: 'id',
    schema: {
      id:   { type: 'string', required: true },
      name: { type: 'string', required: true },
    },
  });

  await store.defineBucket('journal_entries', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      accountId: { type: 'string', required: true },
      debit:     { type: 'number', required: true },
      credit:    { type: 'number', required: true },
    },
  });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:     { type: 'string', required: true },
      status: { type: 'string', required: true },
      total:  { type: 'number', required: true },
      region: { type: 'string', required: true },
    },
  });

  const accounts = store.bucket('accounts');
  const entries = store.bucket('journal_entries');
  const orders = store.bucket('orders');

  // Accounting data
  await accounts.insert({ id: 'a1', name: 'Cash' });
  await accounts.insert({ id: 'a2', name: 'Revenue' });
  await accounts.insert({ id: 'a3', name: 'Expenses' });

  await entries.insert({ id: 'e1', accountId: 'a1', debit: 500, credit: 0 });
  await entries.insert({ id: 'e2', accountId: 'a1', debit: 300, credit: 0 });
  await entries.insert({ id: 'e3', accountId: 'a1', debit: 0, credit: 200 });
  await entries.insert({ id: 'e4', accountId: 'a2', debit: 0, credit: 600 });
  await entries.insert({ id: 'e5', accountId: 'a3', debit: 200, credit: 0 });

  // Orders data
  await orders.insert({ id: 'o1', status: 'paid', total: 300, region: 'EU' });
  await orders.insert({ id: 'o2', status: 'paid', total: 100, region: 'EU' });
  await orders.insert({ id: 'o3', status: 'paid', total: 200, region: 'US' });
  await orders.insert({ id: 'o4', status: 'pending', total: 150, region: 'EU' });
  await orders.insert({ id: 'o5', status: 'shipped', total: 250, region: 'US' });

  // 1. Join + GroupBy: Account balances
  await logic.defineView({
    name: 'accountBalances',
    from: { je: 'journal_entries', a: 'accounts' },
    join: { 'je.accountId': 'a.id' },
    groupBy: 'je.accountId',
    select: {
      accountName: 'a.name',
      balance: { $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }] },
    },
  });

  console.log('Account Balances:');
  for (const row of logic.queryView('accountBalances')) {
    const r = row as any;
    console.log(`  ${r.accountName}: $${r.balance}`);
  }
  // Account Balances:
  //   Cash: $600
  //   Revenue: $-600
  //   Expenses: $200

  // 2. Where + GroupBy: EU-only totals by status
  await logic.defineView({
    name: 'euOrderTotals',
    from: { o: 'orders' },
    where: { 'o.region': 'EU' },
    groupBy: 'o.status',
    select: {
      status: 'o.status',
      total:  { $sum: 'o.total' },
      count:  { $count: '*' },
    },
    reactive: true,
  });

  console.log('\nEU Order Totals:');
  for (const row of logic.queryView('euOrderTotals')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count} orders)`);
  }
  // EU Order Totals:
  //   paid: $400 (2 orders)
  //   pending: $150 (1 orders)

  // 3. OrderBy + Limit: Top 2 statuses by total
  await logic.defineView({
    name: 'topStatuses',
    from: { o: 'orders' },
    groupBy: 'o.status',
    select: {
      status: 'o.status',
      total:  { $sum: 'o.total' },
    },
    orderBy: [{ field: 'total', direction: 'desc' }],
    limit: 2,
    reactive: true,
  });

  console.log('\nTop 2 Statuses by Total:');
  for (const row of logic.queryView('topStatuses')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total}`);
  }
  // Top 2 Statuses by Total:
  //   paid: $600
  //   shipped: $250

  // Boost pending past shipped
  await orders.insert({ id: 'o6', status: 'pending', total: 200, region: 'EU' });
  await logic.settle();

  console.log('\nAfter adding $200 pending order:');
  for (const row of logic.queryView('topStatuses')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total}`);
  }
  // After adding $200 pending order:
  //   paid: $600
  //   pending: $350

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Given buckets `invoices` (fields: `id`, `customerId`, `total`, `status`) and `customers` (fields: `id`, `name`), define a view called `customerReport` that:

1. Joins invoices with customers
2. Groups by `customerId`
3. Shows `customerName`, `invoiceCount`, `totalSpent` (sum of totals), and `avgInvoice` (average total, rounded to 2 decimals)
4. Sorts by `totalSpent` descending
5. Limits to top 5 customers

<details>
<summary>Solution</summary>

```typescript
await logic.defineView({
  name: 'customerReport',
  from: { i: 'invoices', c: 'customers' },
  join: { 'i.customerId': 'c.id' },
  groupBy: 'i.customerId',
  select: {
    customerName: 'c.name',
    invoiceCount: { $count: '*' },
    totalSpent:   { $sum: 'i.total' },
    avgInvoice:   { $round: [{ $avg: 'i.total' }, 2] },
  },
  orderBy: [{ field: 'totalSpent', direction: 'desc' }],
  limit: 5,
});
```

**Key points:**

- Join + groupBy: join first, then group joined rows
- `customerName` comes from the `customers` alias (representative row)
- `$round` wraps `$avg` for clean decimal output
- `orderBy` + `limit` give "top 5 customers by spending"
- This uses `full` materialization (multi-source + groupBy)

</details>

## Summary

- **Joins + groupBy** combine data from multiple sources and then aggregate — join happens first, grouping second
- **Nested expressions** like `{ $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }] }` compute derived aggregates
- **`where`** filters records **before** grouping — excluded records don't contribute to aggregates
- **`orderBy` + `limit`** on aggregated views give "top N" patterns — sort groups, then cap
- Multi-source + groupBy uses **`full` materialization** — consider this for performance planning
- Single-source + groupBy uses **`incremental-aggregate`** for efficient reactive updates
- Combine these patterns for powerful analytical views: pre-filter → join → group → aggregate → sort → limit

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition`, `join`, `groupBy`, `where`, `orderBy`, `limit`
- [View Compiler](../../reference/view-compiler.md) — Compilation strategies
- [Operators](../../reference/operators.md) — Aggregate and arithmetic operators

---

Next: [Record Constraints](../08-constraints/01-record-constraints.md)
