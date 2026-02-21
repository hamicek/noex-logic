# Materialization Strategies

When a reactive view detects a data change, it needs to update its results. The naive approach — re-fetch all source data and re-execute the entire query — works but doesn't scale. noex-logic selects an optimal materialization strategy based on the view definition, using incremental updates when possible and falling back to full recomputation when necessary.

## What You'll Learn

- The four materialization strategies and when each is selected
- How `selectStrategy()` makes the decision
- How incremental indexes work for each strategy
- How to use `explainView()` to inspect a view's structure
- Trade-offs: memory vs. update speed

## The Four Strategies

| Strategy | When used | Update behavior |
|----------|-----------|----------------|
| `incremental-simple` | Single source, no groupBy, no view refs | Add/remove/update individual records in an index |
| `incremental-join` | Multiple sources, no groupBy, no view refs | Maintain per-alias join indexes, expand/contract on delta |
| `incremental-aggregate` | Single source with groupBy, no view refs | Track group membership, recompute only affected groups |
| `full` | View-to-view refs, or multi-source + groupBy | Re-fetch all sources and re-execute the compiled query |

## Strategy Selection

The strategy is selected automatically when you call `defineView()`:

```text
  defineView(definition)
      │
      ├─ Has @viewRef in from?  ─── YES ──► full
      │
      ├─ Has groupBy?
      │   ├─ Multiple sources?  ─── YES ──► full
      │   └─ Single source?     ─── YES ──► incremental-aggregate
      │
      ├─ Multiple sources?      ─── YES ──► incremental-join
      │
      └─ Single source           ─────────► incremental-simple
```

In code, this is the `selectStrategy()` function:

```typescript
function selectStrategy(def: DerivedViewDefinition): ViewStrategy {
  const sources = Object.keys(def.from).length;
  const hasGroupBy = def.groupBy != null;
  const hasViewRef = Object.values(def.from).some(s => s.startsWith('@'));

  if (hasViewRef) return 'full';
  if (hasGroupBy) {
    if (sources > 1) return 'full';
    return 'incremental-aggregate';
  }
  if (sources > 1) return 'incremental-join';
  return 'incremental-simple';
}
```

## incremental-simple

The simplest and fastest strategy. Maintains a Map from source record key to output record:

```text
  Source: orders bucket
  ┌──────┬────────┬───────┐
  │ key  │ status │ total │
  ├──────┼────────┼───────┤
  │ o1   │ paid   │ 100   │
  │ o2   │ draft  │ 200   │
  │ o3   │ paid   │ 50    │
  └──────┴────────┴───────┘

  View: paidOrders (where status = 'paid')
  Index (Map<key, output>):
  ┌──────┬───────────────────┐
  │ o1   │ { id: 'o1', total: 100 } │
  │ o3   │ { id: 'o3', total: 50 }  │
  └──────┴───────────────────┘
```

Delta operations:

| Event | Action |
|-------|--------|
| `inserted` | Evaluate WHERE → if matches, add to index |
| `deleted` | Remove from index by key |
| `updated` | Remove old entry, evaluate WHERE → if matches, add new entry |

No full recompute needed — each mutation touches exactly one index entry.

**Best for:** filtered/projected views over a single bucket (the most common case).

## incremental-join

Maintains a `JoinIndex` per alias, which tracks two mappings:

```text
  Source: orders + customers

  JoinIndex for alias 'o' (orders):
  ┌─────────────────────────────────────────────┐
  │ byJoinValue: customerId → Set<orderKey>     │
  │   'c1' → { 'o1', 'o3' }                    │
  │   'c2' → { 'o2' }                          │
  │                                              │
  │ bySourceKey: orderKey → { joinValue, record }│
  │   'o1' → { joinValue: 'c1', record: {...} } │
  │   'o2' → { joinValue: 'c2', record: {...} } │
  │   'o3' → { joinValue: 'c1', record: {...} } │
  └─────────────────────────────────────────────┘

  JoinIndex for alias 'c' (customers):
  ┌─────────────────────────────────────────────┐
  │ byJoinValue: id → Set<customerKey>          │
  │   'c1' → { 'c1' }                          │
  │   'c2' → { 'c2' }                          │
  │                                              │
  │ bySourceKey: customerKey → { joinValue, ... }│
  │   'c1' → { joinValue: 'c1', record: {...} } │
  │   'c2' → { joinValue: 'c2', record: {...} } │
  └─────────────────────────────────────────────┘
```

When an order is inserted with `customerId: 'c1'`:
1. Look up `'c1'` in the customer JoinIndex → find the customer record
2. Combine order + customer → produce output row
3. Track which composite keys reference this source key

When a customer is updated:
1. Find all orders pointing to this customer (via `byJoinValue`)
2. Rebuild those composite rows
3. Update output

**Best for:** views joining 2+ buckets without aggregation.

## incremental-aggregate

Tracks group membership and recomputes only the affected group:

```text
  Source: orders with groupBy: 'category'

  Group tracking:
  ┌──────────────────────────────────────────────┐
  │ sourceToGroup: orderKey → groupKey            │
  │   'o1' → 'electronics'                       │
  │   'o2' → 'books'                             │
  │   'o3' → 'electronics'                       │
  │                                               │
  │ groupMembers: groupKey → Set<orderKey>        │
  │   'electronics' → { 'o1', 'o3' }             │
  │   'books'       → { 'o2' }                   │
  │                                               │
  │ groupResults: groupKey → output record        │
  │   'electronics' → { category: '...', total: 150 }│
  │   'books'       → { category: '...', total: 200 }│
  └──────────────────────────────────────────────┘
```

When an order is inserted in `'electronics'`:
1. Add to `sourceToGroup` and `groupMembers`
2. Gather all `'electronics'` records from `sourceRows`
3. Recompute aggregate expressions (`$sum`, `$avg`, etc.) for that group only
4. Update `groupResults`

When an order moves from `'electronics'` to `'books'` (update):
1. Remove from old group, add to new group
2. Recompute both affected groups

**Best for:** views with `groupBy` and aggregate operators on a single source.

## full

The fallback strategy — re-fetches all source data and re-executes the compiled view function:

```text
  Store event → ViewManager
      │
      ├─ Fetch all source records (for each alias)
      ├─ Execute compiled view function
      ├─ Replace all cached results
      └─ Notify subscribers
```

Used when:
- **View-to-view references** (`@viewName`) — no way to map a delta from the underlying bucket to the intermediate view's output
- **Multi-source + groupBy** — incremental aggregation across joined sources is complex and error-prone

Even for `full` views, the view is only re-executed when a relevant store event occurs — it's not polling.

## Using explainView()

Use `explainView()` to inspect a view's structure:

```typescript
const logic = await Logic.start({ store });

await logic.defineView({
  name: 'orderSummary',
  from: { o: 'orders', c: 'customers' },
  join: { 'o.customerId': 'c.id' },
  where: { 'o.status': 'paid' },
  groupBy: 'c.name',
  select: {
    customer: 'c.name',
    totalRevenue: { $sum: 'o.total' },
    orderCount: { $count: '*' },
  },
  reactive: true,
});

const explanation = logic.explainView('orderSummary');
console.log(explanation);
// {
//   name: 'orderSummary',
//   sources: { o: 'orders', c: 'customers' },
//   joins: { 'o.customerId': 'c.id' },
//   filters: { 'o.status': 'paid' },
//   groupBy: ['c.name'],
//   select: { customer: 'c.name', totalRevenue: { $sum: 'o.total' }, orderCount: { $count: '*' } },
//   dependencies: []
// }
```

The `dependencies` array lists any view-to-view references. If `from` includes `@salesSummary`, then `dependencies` would contain `['salesSummary']`.

## Trade-offs

| Strategy | Memory overhead | Update speed | When to prefer |
|----------|----------------|-------------|----------------|
| `incremental-simple` | Low (one Map) | O(1) per delta | Most views — single source, filtered/projected |
| `incremental-join` | Medium (index per alias) | O(join fan-out) per delta | Multi-source views without aggregation |
| `incremental-aggregate` | Medium (group tracking) | O(group size) per delta | Grouped views — only affected group recomputes |
| `full` | Low (no index) | O(total data) per refresh | View chains, complex cross-source aggregations |

In practice, most views are `incremental-simple`. The strategy selection is automatic — you don't need to specify it.

## Exercise

For each view definition below, determine which strategy will be selected:

1. Single source, no groupBy, no view refs, with `where`
2. Two sources with a join, no groupBy
3. Single source with `groupBy: 'category'`
4. Single source with `from: { s: '@salesView' }` (view-to-view)
5. Two sources with a join and `groupBy: 'region'`

<details>
<summary>Solution</summary>

1. **`incremental-simple`** — single source, no groupBy, no view refs
2. **`incremental-join`** — multiple sources, no groupBy, no view refs
3. **`incremental-aggregate`** — single source with groupBy, no view refs
4. **`full`** — has a view reference (`@salesView`)
5. **`full`** — multiple sources + groupBy

The decision tree always checks view refs first, then groupBy, then source count.

</details>

## Summary

- noex-logic automatically selects the optimal materialization strategy per view
- **incremental-simple**: fastest — single source → direct index lookup by record key
- **incremental-join**: dual indexes per alias → expand/contract on join field changes
- **incremental-aggregate**: group tracking → recompute only affected groups
- **full**: fallback for view chains and complex multi-source aggregations
- All strategies fall back to full recompute if incremental delta application fails
- Use `explainView()` to inspect sources, joins, filters, and dependencies

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition`, `explainView()`

---

Next: [Performance](./03-performance.md)
