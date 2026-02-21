# Reactive Views

So far, views have materialized their results once at define time. Query them later, and you get the snapshot from that moment. But what if the underlying data changes? With `reactive: true`, views **automatically re-materialize** when source data is inserted, updated, or deleted — no manual refresh needed.

## What You'll Learn

- How to enable reactivity with `reactive: true`
- How the reactive pipeline works (store events → view refresh → subscriber notification)
- The difference between reactive and non-reactive views
- How incremental strategies keep reactive views efficient
- When to use (and when not to use) reactivity

## Reactive vs. Non-Reactive

| Aspect | Non-Reactive (default) | Reactive |
|--------|----------------------|----------|
| **Materialization** | Once, at `defineView()` | At define + on every source change |
| **Event listeners** | None | Set up on all source buckets |
| **`queryView()` results** | Snapshot from define time | Always current |
| **Performance cost** | Zero after define | Per-mutation refresh cost |
| **Use case** | Static reports, one-time queries | Live dashboards, real-time feeds |

## Enabling Reactivity

Add `reactive: true` to any view definition:

```typescript
await logic.defineView({
  name: 'activeOrders',
  from: { o: 'orders' },
  where: { 'o.status': 'active' },
  select: {
    id: 'o.id',
    total: 'o.total',
    customer: 'o.customerName',
  },
  reactive: true,  // ← this is all you need
});
```

From this point, any insert, update, or delete on the `orders` bucket triggers a re-materialization of the `activeOrders` view.

## The Reactive Pipeline

Here's what happens when source data changes:

```text
  Store mutation (insert/update/delete)
        │
        ▼
  ┌─────────────────┐
  │  Bucket Event    │  Store emits 'bucket.orders.inserted' (or .updated/.deleted)
  └─────────────────┘
        │
        ▼
  ┌─────────────────┐
  │  ViewManager     │  Event listener catches it
  │  listener        │
  └─────────────────┘
        │
        ├── Is the delta relevant? (where filter check)
        │   No → skip (no wasted work)
        │   Yes ↓
        │
        ▼
  ┌─────────────────┐
  │  Incremental     │  If possible, apply delta to existing results
  │  or Full         │  Otherwise, re-fetch all sources and re-materialize
  │  refresh         │
  └─────────────────┘
        │
        ▼
  ┌─────────────────┐
  │  Notify          │  Call all subscriber callbacks with new results
  │  subscribers     │
  └─────────────────┘
```

### Relevance Check

Before refreshing, the system checks if the change is relevant to the view. For example, if a view has `where: { 'o.status': 'active' }` and an order with `status: 'pending'` is inserted, the refresh is skipped entirely — the new record wouldn't affect the view results.

### Incremental vs. Full Refresh

The system picks the most efficient refresh strategy:

| View type | Strategy | Behavior |
|-----------|----------|----------|
| Single source, no groupBy | `incremental-simple` | Add/remove/update one row |
| Two sources with join | `incremental-join` | Update join index, recompute affected rows |
| Single source with groupBy | `incremental-aggregate` | Update aggregate state for affected group |
| Multi-source + groupBy, view-to-view | `full` | Re-fetch all sources, recompute everything |

Incremental strategies avoid re-reading the entire dataset, making reactive views efficient even with frequent mutations.

## Reactivity with Different View Types

### Single-Source Reactive View

```typescript
await logic.defineView({
  name: 'expensiveProducts',
  from: { p: 'products' },
  where: { 'p.price': { $gt: 100 } },
  select: { id: 'p.id', name: 'p.name', price: 'p.price' },
  reactive: true,
});

// Insert a cheap product → view not affected
await store.bucket('products').insert({ id: 'p1', name: 'Pen', price: 5 });

// Insert an expensive product → view updates
await store.bucket('products').insert({ id: 'p2', name: 'Laptop', price: 999 });
await logic.settle();

console.log(logic.queryView('expensiveProducts'));
// → [{ id: 'p2', name: 'Laptop', price: 999 }]
```

### Reactive Join View

```typescript
await logic.defineView({
  name: 'orderDetails',
  from: { o: 'orders', c: 'customers' },
  join: { 'o.customerId': 'c.id' },
  select: {
    orderId: 'o.id',
    customerName: 'c.name',
    total: 'o.total',
  },
  reactive: true,
});
```

Changes to either `orders` or `customers` trigger a refresh.

### Reactive Aggregation View

```typescript
await logic.defineView({
  name: 'salesByStatus',
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    total: { $sum: 'o.total' },
    count: { $count: '*' },
  },
  reactive: true,
});
```

Inserting a new order incrementally updates only the affected group's aggregates.

## View-to-View Reactivity

When a reactive view references another view with `@viewName`, changes cascade:

```typescript
await logic.defineView({
  name: 'paidOrders',
  from: { o: 'orders' },
  where: { 'o.status': 'paid' },
  select: { id: 'o.id', total: 'o.total' },
  reactive: true,
});

await logic.defineView({
  name: 'paidSummary',
  from: { po: '@paidOrders' },
  groupBy: 'po.id', // just to aggregate
  select: {
    totalRevenue: { $sum: 'po.total' },
    orderCount: { $count: '*' },
  },
  reactive: true,
});
```

When a new paid order is inserted → `paidOrders` updates → `paidSummary` cascades and updates too.

## Complete Example: Live Dashboard

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'reactive-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:     { type: 'string', required: true },
      status: { type: 'string', required: true },
      total:  { type: 'number', required: true },
    },
  });

  // Reactive view: totals by status
  await logic.defineView({
    name: 'dashboard',
    from: { o: 'orders' },
    groupBy: 'o.status',
    select: {
      status: 'o.status',
      total: { $sum: 'o.total' },
      count: { $count: '*' },
    },
    orderBy: [{ field: 'total', direction: 'desc' }],
    reactive: true,
  });

  const orders = store.bucket('orders');

  // Initial data
  await orders.insert({ id: '1', status: 'paid', total: 100 });
  await orders.insert({ id: '2', status: 'paid', total: 200 });
  await orders.insert({ id: '3', status: 'pending', total: 50 });
  await logic.settle();

  console.log('Initial dashboard:');
  for (const row of logic.queryView('dashboard')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count})`);
  }
  // paid: $300 (2)
  // pending: $50 (1)

  // New order comes in — dashboard updates automatically
  await orders.insert({ id: '4', status: 'paid', total: 500 });
  await logic.settle();

  console.log('\nAfter new paid order:');
  for (const row of logic.queryView('dashboard')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count})`);
  }
  // paid: $800 (3)
  // pending: $50 (1)

  // Update an order status
  await orders.update('3', { id: '3', status: 'paid', total: 50 });
  await logic.settle();

  console.log('\nAfter moving pending → paid:');
  for (const row of logic.queryView('dashboard')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count})`);
  }
  // paid: $850 (4)

  await logic.destroy();
  await store.stop();
}

main();
```

## When to Use Reactivity

**Use `reactive: true` when:**
- Building real-time dashboards or live feeds
- UI components need to stay in sync with data changes
- Subscribing to view updates (covered in next chapter)

**Keep `reactive: false` (default) when:**
- Running one-time reports or exports
- Querying data that doesn't change frequently
- Performance is critical and you control when to re-query

## Exercise

Create two reactive views on a `products` bucket (with fields `id`, `name`, `price`, `category`):

1. **`cheapProducts`** — products with price < 50, showing `id`, `name`, `price`
2. **`categoryStats`** — grouped by `category`, showing `category`, `avgPrice` (average), `count`

Then insert some products and verify both views update after `settle()`.

<details>
<summary>Solution</summary>

```typescript
await logic.defineView({
  name: 'cheapProducts',
  from: { p: 'products' },
  where: { 'p.price': { $lt: 50 } },
  select: { id: 'p.id', name: 'p.name', price: 'p.price' },
  reactive: true,
});

await logic.defineView({
  name: 'categoryStats',
  from: { p: 'products' },
  groupBy: 'p.category',
  select: {
    category: 'p.category',
    avgPrice: { $avg: 'p.price' },
    count: { $count: '*' },
  },
  reactive: true,
});

// Insert products
await store.bucket('products').insert({ id: 'p1', name: 'Pen', price: 5, category: 'office' });
await store.bucket('products').insert({ id: 'p2', name: 'Laptop', price: 999, category: 'tech' });
await store.bucket('products').insert({ id: 'p3', name: 'Notebook', price: 15, category: 'office' });
await logic.settle();

console.log(logic.queryView('cheapProducts'));
// → [{ id: 'p1', name: 'Pen', price: 5 }, { id: 'p3', name: 'Notebook', price: 15 }]

console.log(logic.queryView('categoryStats'));
// → [{ category: 'office', avgPrice: 10, count: 2 }, { category: 'tech', avgPrice: 999, count: 1 }]
```

**Key points:**

- Both views have `reactive: true`
- After inserting, call `logic.settle()` before asserting
- The cheap products view ignores the laptop (price > 50)
- Category stats aggregates across all products

</details>

## Summary

- **`reactive: true`** makes a view auto-refresh on source data changes
- The system uses **store events** to detect changes and triggers a refresh pipeline
- **Relevance checks** skip unnecessary refreshes (e.g., filtered-out inserts)
- **Incremental strategies** (simple, join, aggregate) avoid full recomputation when possible
- **View-to-view reactivity** cascades: parent view change → child view refresh
- Always call **`logic.settle()`** before reading results after a mutation
- Use reactivity for live data; skip it for static reports

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition.reactive`
- [View Compiler](../../reference/view-compiler.md) — Materialization strategies

---

Next: [Subscribe and Unsubscribe](./02-subscribe-and-unsubscribe.md)
