# What Are Derived Views?

Computed fields add calculated values to individual records. But what if you need to see data **across** records — filter orders by status, select specific fields, or combine data from multiple buckets? That's what derived views do. They're declarative queries that you define once, and the system materializes and (optionally) keeps up to date automatically.

## What You'll Learn

- The problem derived views solve
- The `DerivedViewDefinition` interface
- How to create a view with `defineView()`
- How to query a view with `queryView()`
- How to remove a view with `dropView()`
- Introspection with `listViews()` and `explainView()`

## The Problem

Imagine you have an `orders` bucket and you frequently need:

- All orders with status "shipped"
- Just the `id`, `customer`, and `total` fields
- Sorted by total, highest first

Without views, you'd write this logic every time:

```typescript
const allOrders = await store.bucket('orders').all();
const shipped = allOrders
  .filter(o => (o as any).status === 'shipped')
  .map(o => ({
    id: (o as any).id,
    customer: (o as any).customer,
    total: (o as any).total,
  }))
  .sort((a, b) => b.total - a.total);
```

This is imperative, repetitive, and doesn't update automatically when data changes. Derived views solve all three problems.

## DerivedViewDefinition

A view is defined with a `DerivedViewDefinition` object:

```typescript
interface DerivedViewDefinition {
  name: string;                            // unique view name
  from: Record<string, string>;            // alias → bucket (or '@viewName')
  join?: Record<string, string>;           // join conditions
  where?: Record<string, unknown>;         // filter conditions
  groupBy?: string | string[];             // aggregation grouping
  select: Record<string, string | Expression>;  // output fields
  reactive?: boolean;                      // auto-refresh on changes
  orderBy?: { field: string; direction?: 'asc' | 'desc' }[];
  limit?: number;                          // max results
}
```

For this chapter, we'll focus on the core fields:

| Field | Purpose |
|-------|---------|
| `name` | Unique identifier for the view |
| `from` | Data sources — maps aliases to bucket names |
| `select` | Output fields — what the view returns |
| `where` | Filter conditions (covered in depth in [5.3](./03-filtering-and-selecting.md)) |
| `orderBy` | Sort order (covered in [5.3](./03-filtering-and-selecting.md)) |
| `limit` | Maximum number of results (covered in [5.3](./03-filtering-and-selecting.md)) |

The other fields (`join`, `groupBy`, `reactive`) are covered in later chapters.

## The View Pipeline

When a view is queried, data flows through a pipeline:

```text
  Source data (from buckets)
        │
        ▼
  ┌─────────────┐
  │    Join      │  Combine records from multiple sources
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Filter     │  Apply 'where' conditions
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   GroupBy    │  Group and aggregate (if specified)
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Select     │  Pick and transform output fields
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   OrderBy    │  Sort results
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Limit      │  Truncate to max count
  └─────────────┘
        │
        ▼
  View results
```

For simple single-source views, only Filter → Select → OrderBy → Limit are relevant.

## Creating a View

Use `logic.defineView()` with a definition object:

```typescript
await logic.defineView({
  name: 'shippedOrders',
  from: { o: 'orders' },
  where: { 'o.status': 'shipped' },
  select: {
    id: 'o.id',
    customer: 'o.customer',
    total: 'o.total',
  },
  orderBy: [{ field: 'total', direction: 'desc' }],
});
```

Let's break this down:

- **`name: 'shippedOrders'`** — the view's unique identifier
- **`from: { o: 'orders' }`** — use the `orders` bucket with alias `o`
- **`where: { 'o.status': 'shipped' }`** — only include records where `status === 'shipped'`
- **`select`** — output three fields, each referencing `alias.field`
- **`orderBy`** — sort by `total` descending

The alias `o` is a short name you choose for the `orders` bucket. All field references in `where` and `select` use the format `alias.field`.

## Querying a View

Use `logic.queryView()` to get the current results:

```typescript
const results = logic.queryView('shippedOrders');
console.log(results);
// [
//   { id: 'o3', customer: 'Alice', total: 500 },
//   { id: 'o1', customer: 'Bob', total: 350 },
// ]
```

`queryView()` returns an array of plain objects with the fields defined in `select`. The results are **materialized** — computed when the view is defined and cached. Calling `queryView()` returns a copy of the cached results, so it's fast.

## Dropping a View

Use `logic.dropView()` to remove a view:

```typescript
const dropped = await logic.dropView('shippedOrders');
console.log(dropped); // true

const again = await logic.dropView('shippedOrders');
console.log(again);   // false — already dropped
```

After dropping, `queryView('shippedOrders')` throws a `ViewError`.

## View Names Must Be Unique

Defining a view with a name that already exists throws an error:

```typescript
await logic.defineView({ name: 'myView', from: { o: 'orders' }, select: { id: 'o.id' } });

// Throws: 'View "myView" already exists'
await logic.defineView({ name: 'myView', from: { o: 'orders' }, select: { id: 'o.id' } });
```

Drop the existing view first if you want to redefine it.

## Introspection

### listViews()

Get a summary of all defined views:

```typescript
const views = logic.listViews();
// [
//   { name: 'shippedOrders', from: { o: 'orders' }, reactive: false, resultCount: 2 },
//   { name: 'topProducts', from: { p: 'products' }, reactive: true, resultCount: 10 },
// ]
```

### explainView()

Get a structural explanation of how a view derives its data:

```typescript
const explanation = logic.explainView('shippedOrders');
// {
//   name: 'shippedOrders',
//   sources: { o: 'orders' },
//   joins: {},
//   filters: { 'o.status': 'shipped' },
//   groupBy: [],
//   select: { id: 'o.id', customer: 'o.customer', total: 'o.total' },
//   dependencies: [],
// }
```

This is useful for debugging and understanding how a view is constructed.

## Complete Example: Order Status Dashboard

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'view-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      customer: { type: 'string', required: true },
      status:   { type: 'string', required: true },
      total:    { type: 'number', required: true },
    },
  });

  const orders = store.bucket('orders');
  await orders.insert({ id: 'o1', customer: 'Alice', status: 'shipped', total: 350 });
  await orders.insert({ id: 'o2', customer: 'Bob', status: 'pending', total: 120 });
  await orders.insert({ id: 'o3', customer: 'Charlie', status: 'shipped', total: 500 });
  await orders.insert({ id: 'o4', customer: 'Diana', status: 'cancelled', total: 80 });
  await orders.insert({ id: 'o5', customer: 'Eve', status: 'pending', total: 200 });

  // View 1: Shipped orders, sorted by total (descending)
  await logic.defineView({
    name: 'shippedOrders',
    from: { o: 'orders' },
    where: { 'o.status': 'shipped' },
    select: {
      id: 'o.id',
      customer: 'o.customer',
      total: 'o.total',
    },
    orderBy: [{ field: 'total', direction: 'desc' }],
  });

  // View 2: Pending orders
  await logic.defineView({
    name: 'pendingOrders',
    from: { o: 'orders' },
    where: { 'o.status': 'pending' },
    select: {
      id: 'o.id',
      customer: 'o.customer',
      total: 'o.total',
    },
  });

  console.log('Shipped:');
  for (const order of logic.queryView('shippedOrders')) {
    console.log(`  ${(order as any).customer}: $${(order as any).total}`);
  }
  // Shipped:
  //   Charlie: $500
  //   Alice: $350

  console.log('Pending:');
  for (const order of logic.queryView('pendingOrders')) {
    console.log(`  ${(order as any).customer}: $${(order as any).total}`);
  }
  // Pending:
  //   Bob: $120
  //   Eve: $200

  // Introspection
  const allViews = logic.listViews();
  console.log(`Total views: ${allViews.length}`);
  // Total views: 2

  for (const view of allViews) {
    console.log(`  ${view.name}: ${view.resultCount} results`);
  }
  //   shippedOrders: 2 results
  //   pendingOrders: 2 results

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Given a `products` bucket with fields `id`, `name`, `category`, `price`, and `inStock` (boolean), define two views:

1. **`availableProducts`** — all products where `inStock` is `true`, showing `id`, `name`, and `price`
2. **`cheapProducts`** — all products with `price` less than 50, showing `name` and `price`, sorted by price ascending, limited to 5 results

<details>
<summary>Solution</summary>

```typescript
await logic.defineView({
  name: 'availableProducts',
  from: { p: 'products' },
  where: { 'p.inStock': true },
  select: {
    id: 'p.id',
    name: 'p.name',
    price: 'p.price',
  },
});

await logic.defineView({
  name: 'cheapProducts',
  from: { p: 'products' },
  where: { 'p.price': { $lt: 50 } },
  select: {
    name: 'p.name',
    price: 'p.price',
  },
  orderBy: [{ field: 'price', direction: 'asc' }],
  limit: 5,
});
```

**Key points:**

- The alias `p` is arbitrary — you could use `prod` or any name
- `where` uses simple equality for `inStock` and a `$lt` operator for `price`
- `orderBy` references the output field name `price`, not `p.price`
- `limit: 5` caps the results after sorting

</details>

## Summary

- **Derived views** are declarative queries over store buckets — define once, query anytime
- `DerivedViewDefinition` describes the view: `name`, `from`, `where`, `select`, `orderBy`, `limit`
- **`from`** maps aliases to bucket names — use `alias.field` format everywhere
- **`defineView()`** validates, compiles, and materializes the view immediately
- **`queryView()`** returns a copy of the cached results — fast and synchronous
- **`dropView()`** removes the view and cleans up subscriptions
- View names must be **unique** — drop first to redefine
- **`listViews()`** and **`explainView()`** provide introspection

## API Reference

- [Derived Views](../../reference/derived-views.md) — `defineView()`, `queryView()`, `DerivedViewDefinition`

---

Next: [Single-Source Views](./02-single-source-views.md)
