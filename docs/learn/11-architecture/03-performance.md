# Performance

noex-logic is designed for correctness first, but there are patterns and trade-offs to keep in mind as your data grows. This chapter covers practical optimization tips, memory considerations, and how to benchmark your setup.

## What You'll Learn

- How to minimize unnecessary view refreshes
- Memory footprint of incremental indexes
- When to use `reactive: true` vs. on-demand `queryView()`
- How `settle()` interacts with performance
- Benchmarking patterns for your specific workload

## Reducing View Refreshes

Every reactive view subscribes to store events on its source buckets. Each event triggers either an incremental delta or a full recompute. You can reduce unnecessary work:

### 1. Use Specific WHERE Conditions

Simple equality conditions enable early filtering — the ViewManager can skip deltas that obviously don't match:

```typescript
// Good: simple equality — ViewManager can skip events
// where o.status !== 'active'
await logic.defineView({
  name: 'activeOrders',
  from: { o: 'orders' },
  where: { 'o.status': 'active' },
  select: { id: 'o.id', total: 'o.total' },
  reactive: true,
});
```

Complex conditions (`$gt`, `$or`, `$and`) are always evaluated — the ViewManager can't short-circuit them without executing the expression.

### 2. Only Use reactive: true When Needed

If you only query a view occasionally (e.g., on a button click or page load), you don't need reactivity:

```typescript
// No reactivity — view is computed once at define time
// and re-queried on demand
await logic.defineView({
  name: 'monthlyReport',
  from: { o: 'orders' },
  groupBy: 'o.month',
  select: {
    month: 'o.month',
    total: { $sum: 'o.amount' },
  },
  // reactive: false (default)
});

// Query when needed — returns the snapshot from define time
const report = logic.queryView('monthlyReport');
```

Non-reactive views don't subscribe to store events, so they have zero overhead after initial materialization. The downside is they return stale data — the results reflect the state at define time.

### 3. Limit Result Size

Use `limit` to cap the number of results:

```typescript
await logic.defineView({
  name: 'top10Products',
  from: { p: 'products' },
  select: { name: 'p.name', revenue: 'p.revenue' },
  orderBy: [{ field: 'revenue', direction: 'desc' }],
  limit: 10,
  reactive: true,
});
```

`limit` is applied after sorting, so it works like SQL's `ORDER BY ... LIMIT`.

### 4. Minimize View-to-View Chains

Views referencing other views (`@viewName`) always use the `full` strategy, meaning every change in the source data triggers a complete re-execution of the entire chain. Keep chains short:

```text
✓ bucket → view A → view B (2 levels — acceptable)
✗ bucket → view A → view B → view C → view D (4 levels — each change cascades)
```

If possible, flatten the chain into a single view with joins.

## Memory Footprint

Each materialization strategy has different memory characteristics:

### incremental-simple

- One `Map<key, outputRecord>` entry per matching source record
- Memory: proportional to result count
- Grows/shrinks as records are inserted/deleted

### incremental-join

- One `JoinIndex` per alias in the `from` clause
- Each index has two Maps: `byJoinValue` and `bySourceKey`
- Plus a `sourceToComposites` Map tracking which composites each source participates in
- Memory: proportional to (source record count) * (number of aliases)

### incremental-aggregate

- One `sourceRows` Map (all qualifying source records)
- One `sourceToGroup` Map (source key → group key)
- One `groupMembers` Map (group key → Set of source keys)
- One `groupResults` Map (group key → output record)
- Memory: proportional to source record count + group count

### full (no index)

- Only stores the output array — no incremental index
- Memory: proportional to result count
- But every refresh re-fetches all source data temporarily

## Computed Fields: Update Batching

Computed fields recompute all fields for a record in a single update:

```typescript
await logic.defineComputed('orders', {
  subtotal:  { depends: ['qty', 'unitPrice'], expr: { $multiply: ['$qty', '$unitPrice'] } },
  tax:       { depends: ['qty', 'unitPrice'], expr: { $multiply: [{ $multiply: ['$qty', '$unitPrice'] }, 0.21] } },
  total:     { depends: ['subtotal', 'tax'],  expr: { $add: ['$subtotal', '$tax'] } },
});
```

These three fields are sorted topologically (`subtotal` → `tax` → `total`) and computed in one pass. The result is a single `bucket.update()` call, emitting one `updated` event — not three.

## Settle Behavior

`logic.settle()` is a loop that waits until **all** asynchronous work is done:

```text
  logic.settle()
      │
      ├─ computed.settle()
      │   ├─ store.settle()      ← wait for pending store queries
      │   └─ while (inflight > 0):
      │       await all inflight recomputations
      │       store.settle()     ← again, in case recomps triggered more
      │
      └─ views.settle()
          ├─ store.settle()
          └─ while (inflight > 0):
              await all inflight view refreshes
              store.settle()
```

In production, you typically don't call `settle()` — the system is eventually consistent. In tests, `settle()` is essential for deterministic assertions.

## Benchmarking Pattern

To measure the impact of a specific view or computed field definition, use this pattern:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function benchmark() {
  const store = await Store.start({ name: 'bench' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      category: { type: 'string', required: true },
      amount:   { type: 'number', required: true },
    },
  });

  // Seed data
  const bucket = store.bucket('orders');
  for (let i = 0; i < 10000; i++) {
    await bucket.insert({
      id: String(i),
      category: ['A', 'B', 'C'][i % 3],
      amount: Math.random() * 1000,
    });
  }

  // Measure view definition (includes initial materialization)
  const defineStart = performance.now();
  await logic.defineView({
    name: 'categoryTotals',
    from: { o: 'orders' },
    groupBy: 'o.category',
    select: {
      category: 'o.category',
      total: { $sum: 'o.amount' },
      count: { $count: '*' },
    },
    reactive: true,
  });
  const defineTime = performance.now() - defineStart;
  console.log(`Define + materialize: ${defineTime.toFixed(1)}ms`);

  // Measure incremental update
  const updateStart = performance.now();
  await bucket.insert({ id: '99999', category: 'A', amount: 500 });
  await logic.settle();
  const updateTime = performance.now() - updateStart;
  console.log(`Incremental update: ${updateTime.toFixed(1)}ms`);

  // Measure query
  const queryStart = performance.now();
  const results = logic.queryView('categoryTotals');
  const queryTime = performance.now() - queryStart;
  console.log(`Query: ${queryTime.toFixed(3)}ms (${results.length} groups)`);

  await logic.destroy();
  await store.stop();
}

benchmark();
```

## Exercise

You have an application with these views:

1. `recentOrders` — last 100 orders, reactive, single source
2. `customerRevenue` — revenue grouped by customer, reactive, join (orders + customers)
3. `dashboardSummary` — references `@customerRevenue`, reactive

Identify the strategy for each view and suggest one optimization.

<details>
<summary>Solution</summary>

**Strategies:**

1. `recentOrders` → **incremental-simple** (single source, no groupBy, no view refs)
2. `customerRevenue` → **full** (multiple sources + groupBy)
3. `dashboardSummary` → **full** (view-to-view reference)

**Optimization suggestions:**

- `customerRevenue` uses `full` because it has both a join AND groupBy. If you can pre-join the customer name into the orders bucket (e.g., as a denormalized `customerName` field), you can reduce it to a single source with groupBy, upgrading to **incremental-aggregate**.
- `dashboardSummary` is a view chain — every change to orders triggers a full recompute of `customerRevenue`, then a full recompute of `dashboardSummary`. Consider merging them into a single view or making `dashboardSummary` non-reactive (query it on demand instead).
- `recentOrders` with `limit: 100` already has a natural result cap, which is good.

</details>

## Summary

- Use **simple equality** in `where` to enable delta skip optimization
- Only use **`reactive: true`** for views that need live updates — non-reactive views have zero update overhead
- Use **`limit`** to cap result size
- **Minimize view chains** — each level uses the `full` strategy
- Computed fields are **batched** — multiple fields per record produce one store update event
- **`settle()`** loops until quiescent — use it in tests, not typically in production
- Benchmark with real data volumes to understand your specific trade-offs

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition`, `explainView()`
- [Logic](../../reference/logic.md) — `settle()`

---

Next: [Invoice System](../12-projects/01-invoice-system.md)
