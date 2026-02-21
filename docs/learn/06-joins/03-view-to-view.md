# View-to-View References

Sometimes you need to build a view on top of another view's results — filtering a summary, combining a pre-joined view with additional data, or creating layered abstractions. View-to-view references let you use an existing view as a data source, just like a bucket.

## What You'll Learn

- How to reference another view with the `@viewName` syntax
- How view-to-view references work in the pipeline
- How cyclic dependency detection protects you
- When to use layered views vs. a single complex view
- Performance implications of view references

## The `@` Syntax

To reference another view as a data source, prefix the view name with `@` in the `from` field:

```typescript
from: { ab: '@accountBalances' }
//            ^
//            @ prefix = view reference (not a bucket)
```

Without the `@` prefix, the system looks for a bucket. With it, the system reads the referenced view's current results as if they were records in a bucket.

## Building Layered Views

A common pattern is to build a summary view first, then filter or transform it:

```typescript
// Layer 1: Join + aggregate (bucket → summary)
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

// Layer 2: Filter the summary (view → filtered view)
await logic.defineView({
  name: 'positiveBalances',
  from: { ab: '@accountBalances' },
  where: { 'ab.balance': { $gt: 0 } },
  select: {
    accountName: 'ab.accountName',
    balance: 'ab.balance',
  },
});
```

The second view treats the first view's results as its input data:

```text
  journal_entries + accounts
           │
           ▼
  ┌────────────────────┐
  │  accountBalances    │  (join + groupBy + aggregate)
  │  ────────────────── │
  │  Cash:     500      │
  │  Revenue: -300      │
  │  Expenses: 200      │
  └────────┬───────────┘
           │
           ▼
  ┌────────────────────┐
  │  positiveBalances   │  (filter balance > 0)
  │  ────────────────── │
  │  Cash:     500      │
  │  Expenses: 200      │
  └────────────────────┘
```

## View Chains

You can chain multiple levels — view A → view B → view C:

```typescript
// Level 1: Base data
await logic.defineView({
  name: 'view_a',
  from: { d: 'data' },
  select: { id: 'd.id', value: 'd.value' },
});

// Level 2: Transform
await logic.defineView({
  name: 'view_b',
  from: { a: '@view_a' },
  where: { 'a.value': { $gt: 10 } },
  select: { id: 'a.id', value: 'a.value' },
});

// Level 3: Further transform
await logic.defineView({
  name: 'view_c',
  from: { b: '@view_b' },
  select: {
    id: 'b.id',
    doubled: { $multiply: ['$b.value', 2] },
  },
});
```

Each level has access to the output fields of the previous level (as defined in its `select`).

## Cyclic Dependency Detection

The system detects and rejects cyclic references at define time:

```typescript
// Self-reference — rejected immediately
await logic.defineView({
  name: 'self_ref',
  from: { s: '@self_ref' },
  select: { id: 's.id' },
});
// Throws: CyclicViewDependencyError
```

Indirect cycles are also detected:

```typescript
// A depends on B, B depends on A — indirect cycle
await logic.defineView({
  name: 'view_x',
  from: { y: '@view_y' },   // view_y doesn't exist yet or depends on view_x
  select: { id: 'y.id' },
});
// Throws: CyclicViewDependencyError (if view_y references view_x)
```

Referencing a non-existent view also throws:

```typescript
await logic.defineView({
  name: 'broken',
  from: { x: '@nonexistent' },
  select: { id: 'x.id' },
});
// Throws: ViewError — referenced view "nonexistent" does not exist
```

## Introspection: Dependencies

Use `explainView()` to see which views a view depends on:

```typescript
const explanation = logic.explainView('positiveBalances');
console.log(explanation.dependencies);
// ['accountBalances']
```

This is useful for understanding the view graph and debugging issues.

## Performance Notes

View-to-view references always use the **`full`** materialization strategy. This means the dependent view recomputes all its results whenever the source view changes — it doesn't use incremental updates.

| View type | Strategy |
|-----------|----------|
| Single bucket, no groupBy | `incremental-simple` |
| Two buckets, no groupBy | `incremental-join` |
| Single bucket with groupBy | `incremental-aggregate` |
| **View reference** | **`full`** |
| Multi-source with groupBy | `full` |

For small to medium result sets, full materialization is fast. For large result sets that change frequently, consider combining operations into a single view definition instead of layering.

## When to Layer vs. Combine

**Use layered views when:**

- The intermediate view is useful on its own (queried independently)
- The logic is complex and easier to understand in steps
- Different consumers need different subsets of the same base view

**Use a single view when:**

- The intermediate results aren't needed independently
- Performance is critical and the data set is large
- The combined logic isn't overly complex

## Complete Example: Accounting Dashboard

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'view-ref-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('accounts', {
    key: 'id',
    schema: {
      id:   { type: 'string', required: true },
      name: { type: 'string', required: true },
      type: { type: 'string', required: true },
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

  const accounts = store.bucket('accounts');
  const entries = store.bucket('journal_entries');

  await accounts.insert({ id: 'a1', name: 'Cash', type: 'asset' });
  await accounts.insert({ id: 'a2', name: 'Revenue', type: 'income' });
  await accounts.insert({ id: 'a3', name: 'Rent', type: 'expense' });

  await entries.insert({ id: 'e1', accountId: 'a1', debit: 1000, credit: 0 });
  await entries.insert({ id: 'e2', accountId: 'a2', debit: 0, credit: 800 });
  await entries.insert({ id: 'e3', accountId: 'a1', debit: 0, credit: 300 });
  await entries.insert({ id: 'e4', accountId: 'a3', debit: 300, credit: 0 });

  // Layer 1: Account balances (join + groupBy)
  await logic.defineView({
    name: 'accountBalances',
    from: { je: 'journal_entries', a: 'accounts' },
    join: { 'je.accountId': 'a.id' },
    groupBy: 'je.accountId',
    select: {
      accountName: 'a.name',
      accountType: 'a.type',
      balance: { $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }] },
    },
  });

  console.log('All Account Balances:');
  for (const row of logic.queryView('accountBalances')) {
    const r = row as any;
    console.log(`  ${r.accountName} (${r.accountType}): $${r.balance}`);
  }
  // All Account Balances:
  //   Cash (asset): $700
  //   Revenue (income): $-800
  //   Rent (expense): $300

  // Layer 2: Only positive balances
  await logic.defineView({
    name: 'positiveBalances',
    from: { ab: '@accountBalances' },
    where: { 'ab.balance': { $gt: 0 } },
    select: {
      accountName: 'ab.accountName',
      balance: 'ab.balance',
    },
    orderBy: [{ field: 'balance', direction: 'desc' }],
  });

  console.log('\nPositive Balances:');
  for (const row of logic.queryView('positiveBalances')) {
    const r = row as any;
    console.log(`  ${r.accountName}: $${r.balance}`);
  }
  // Positive Balances:
  //   Cash: $700
  //   Rent: $300

  // Layer 2 (alt): Expense accounts only
  await logic.defineView({
    name: 'expenseBalances',
    from: { ab: '@accountBalances' },
    where: { 'ab.accountType': 'expense' },
    select: {
      accountName: 'ab.accountName',
      spent: 'ab.balance',
    },
  });

  console.log('\nExpense Balances:');
  for (const row of logic.queryView('expenseBalances')) {
    const r = row as any;
    console.log(`  ${r.accountName}: $${r.spent}`);
  }
  // Expense Balances:
  //   Rent: $300

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

You have a `sales` bucket (fields: `id`, `region`, `amount`) and a view called `regionalTotals` that groups sales by region and sums amounts. Define a view called `topRegions` that:

1. References `@regionalTotals`
2. Filters to regions where `total` is greater than 1000
3. Shows `region` and `total`
4. Sorts by `total` descending, limited to 3 results

<details>
<summary>Solution</summary>

```typescript
await logic.defineView({
  name: 'topRegions',
  from: { rt: '@regionalTotals' },
  where: { 'rt.total': { $gt: 1000 } },
  select: {
    region: 'rt.region',
    total: 'rt.total',
  },
  orderBy: [{ field: 'total', direction: 'desc' }],
  limit: 3,
});
```

**Key points:**

- `@regionalTotals` references the existing view
- The alias `rt` gives a short name to the view's results
- `where`, `orderBy`, and `limit` all work the same as with bucket-backed views
- The output fields (`region`, `total`) must match what `regionalTotals` produces in its `select`

</details>

## Summary

- **`@viewName`** in `from` references another view's results as input data
- View-to-view references let you build **layered** abstractions: summary → filter → dashboard
- **Chains** are supported: view A → view B → view C (arbitrary depth)
- **Cyclic references** are detected at define time — self-references and indirect cycles both throw `CyclicViewDependencyError`
- Referencing a **non-existent view** throws `ViewError`
- **`explainView()`** shows dependencies for debugging
- View references always use **`full` materialization** — consider combining into a single view for performance-critical paths
- **Layer** when intermediate results are useful independently; **combine** when only the final result matters

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition`, `@viewName` syntax
- [View Manager](../../reference/view-manager.md) — `explainView()`, `CyclicViewDependencyError`

---

Next: [GroupBy Basics](../07-aggregations/01-groupby-basics.md)
