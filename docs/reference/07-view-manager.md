# View Manager

> Manages derived views — cross-bucket queries with joins, filters, aggregations, and reactive updates that automatically re-compute when source data changes.

## Import

```typescript
import { ViewManager } from '@hamicek/noex-logic';

import type {
  DerivedViewDefinition,
  DerivedViewExplanation,
  DerivedViewInfo,
  OrderBySpec,
} from '@hamicek/noex-logic';
```

## Constructor

```typescript
new ViewManager(store: Store, evaluator: ExpressionEvaluator)
```

Creates a new `ViewManager` bound to a store and an expression evaluator.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| store | `Store` | yes | The noex-store instance to query source data from |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator configured with operators |

**Example:**

```typescript
import { createEvaluator, ViewManager } from '@hamicek/noex-logic';

const evaluator = createEvaluator();
const manager = new ViewManager(store, evaluator);
```

---

## Instance Methods

### manager.define()

```typescript
define(definition: DerivedViewDefinition): Promise<void>
```

Defines a new derived view. Validates the definition, detects cyclic view-to-view dependencies, compiles the view into an executable pipeline, executes the initial materialization, and sets up reactive subscriptions if `reactive: true`.

If a view with the same name already exists, throws an error. Drop the existing view first to redefine.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| definition | [`DerivedViewDefinition`](#derivedviewdefinition) | yes | View definition including sources, joins, filters, and select |

**Returns:** `Promise<void>`

**Throws:**

- [`ViewError`](./14-errors.md#viewerror) — view with the same name already exists
- [`ViewError`](./14-errors.md#viewerror) — invalid definition (no sources, unknown join alias, referenced view not found)
- [`CyclicViewDependencyError`](./14-errors.md#cyclicviewdependencyerror) — defining the view would create a circular dependency chain

**Example — single source:**

```typescript
await manager.define({
  name: 'expensive-products',
  from: { p: 'products' },
  where: { 'p.price': { $gt: 100 } },
  select: {
    name: 'p.name',
    price: 'p.price',
  },
  orderBy: [{ field: 'price', direction: 'desc' }],
  reactive: true,
});
```

**Example — join with aggregation:**

```typescript
await manager.define({
  name: 'order-totals',
  from: { o: 'orders', i: 'order-items' },
  join: { 'i.orderId': 'o.id' },
  where: { 'o.status': 'confirmed' },
  groupBy: 'o.id',
  select: {
    orderId: 'o.id',
    customer: 'o.customer',
    total: { $sum: 'i.amount' },
    itemCount: { $count: 'i.id' },
  },
  reactive: true,
});
```

**Example — view-to-view reference:**

```typescript
await manager.define({
  name: 'top-orders',
  from: { t: '@order-totals' },
  select: {
    orderId: 't.orderId',
    customer: 't.customer',
    total: 't.total',
  },
  orderBy: [{ field: 'total', direction: 'desc' }],
  limit: 10,
});
```

View-to-view references use the `@viewName` syntax in the `from` map. The referenced view must already be defined.

---

### manager.drop()

```typescript
drop(name: string): boolean
```

Removes a derived view, cleans up reactive event listeners and subscriber callbacks. Materialized results are discarded.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Name of the view to drop |

**Returns:** `boolean` — `true` if the view existed and was removed, `false` otherwise

**Example:**

```typescript
const dropped = manager.drop('expensive-products');
// true — view removed, listeners detached
```

---

### manager.query()

```typescript
query(name: string): Record<string, unknown>[]
```

Returns the current materialized results of a view. The returned array is a shallow copy — modifying it does not affect the view's internal state.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Name of the view to query |

**Returns:** `Record<string, unknown>[]` — array of output records

**Throws:** [`ViewError`](./14-errors.md#viewerror) — view not found

**Example:**

```typescript
const results = manager.query('expensive-products');
for (const row of results) {
  console.log(row.name, row.price);
}
```

---

### manager.subscribe()

```typescript
subscribe(
  name: string,
  callback: (data: Record<string, unknown>[]) => void,
): () => void
```

Subscribes to result changes. The callback is invoked whenever the view's materialized results change (after reactive re-computation or incremental delta application). Returns a synchronous unsubscribe function.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Name of the view to subscribe to |
| callback | `(data: Record<string, unknown>[]) => void` | yes | Called with a shallow copy of the new results |

**Returns:** `() => void` — synchronous unsubscribe function

**Throws:** [`ViewError`](./14-errors.md#viewerror) — view not found

**Example:**

```typescript
const unsub = manager.subscribe('expensive-products', (results) => {
  console.log('Updated:', results.length, 'products');
});

// Later: stop listening
unsub();
```

---

### manager.explain()

```typescript
explain(name: string): DerivedViewExplanation
```

Returns a structural explanation of how a view derives its data — sources, join conditions, filters, groupBy fields, select spec, and view-to-view dependencies.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Name of the view to explain |

**Returns:** [`DerivedViewExplanation`](#derivedviewexplanation)

**Throws:** [`ViewError`](./14-errors.md#viewerror) — view not found

**Example:**

```typescript
const explanation = manager.explain('order-totals');
console.log(explanation.sources);      // { o: 'orders', i: 'order-items' }
console.log(explanation.joins);        // { 'i.orderId': 'o.id' }
console.log(explanation.groupBy);      // ['o.id']
console.log(explanation.dependencies); // [] (no view-to-view refs)
```

---

### manager.list()

```typescript
list(): DerivedViewInfo[]
```

Lists all defined views with summary information.

**Returns:** [`DerivedViewInfo[]`](#derivedviewinfo) — array of view summaries (empty array if none defined)

**Example:**

```typescript
const views = manager.list();
for (const view of views) {
  console.log(view.name, view.reactive, view.resultCount);
}
```

---

### manager.get()

```typescript
get(name: string): DerivedViewDefinition | undefined
```

Returns the full definition of a specific view, or `undefined` if not found.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Name of the view |

**Returns:** `DerivedViewDefinition | undefined`

**Example:**

```typescript
const def = manager.get('expensive-products');
if (def) {
  console.log(def.from, def.select);
}
```

---

### manager.settle()

```typescript
settle(): Promise<void>
```

Waits for all in-flight reactive refreshes to complete. Repeatedly drains pending refresh promises and calls `store.settle()` until no more pending operations exist.

Essential in tests to ensure reactive views have been updated after source data changes.

**Returns:** `Promise<void>`

**Example:**

```typescript
await store.bucket('products').insert({ id: '1', name: 'Widget', price: 150 });
await manager.settle();

const results = manager.query('expensive-products');
// results now includes the newly inserted product
```

---

### manager.destroy()

```typescript
destroy(): Promise<void>
```

Destroys all views — tears down reactive event listeners, clears subscriber callbacks, and discards materialized results. After calling `destroy()`, the manager no longer reacts to store events.

**Returns:** `Promise<void>`

**Example:**

```typescript
await manager.destroy();
```

---

## Types

### DerivedViewDefinition

Configuration for a derived view — a cross-bucket query with joins, filters, and expressions.

```typescript
interface DerivedViewDefinition {
  readonly name: string;
  readonly from: Record<string, string>;
  readonly join?: Record<string, string>;
  readonly where?: Record<string, unknown>;
  readonly groupBy?: string | readonly string[];
  readonly select: Record<string, string | Expression>;
  readonly reactive?: boolean;
  readonly orderBy?: readonly OrderBySpec[];
  readonly limit?: number;
}
```

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `name` | `string` | yes | Unique name for this view |
| `from` | `Record<string, string>` | yes | Alias → bucket name mapping. Use `'@viewName'` to reference another view |
| `join` | `Record<string, string>` | no | Join conditions in `'alias.field': 'alias.field'` format |
| `where` | `Record<string, unknown>` | no | Filter conditions with alias-prefixed field names. Supports [WhereFilter operators](#where-filter-operators) |
| `groupBy` | `string \| readonly string[]` | no | Fields to group by (for aggregations). Uses `'alias.field'` format |
| `select` | `Record<string, string \| Expression>` | yes | Output fields: `'alias.field'` for plain references, or an [`Expression`](./02-expression-evaluator.md#expression) |
| `reactive` | `boolean` | no | If `true`, automatically re-compute when source data changes. Default: `false` |
| `orderBy` | `readonly OrderBySpec[]` | no | Sort order for results |
| `limit` | `number` | no | Maximum number of result records |

---

### OrderBySpec

Sort specification for view results.

```typescript
interface OrderBySpec {
  readonly field: string;
  readonly direction?: 'asc' | 'desc';
}
```

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `field` | `string` | — | Output field name to sort by |
| `direction` | `'asc' \| 'desc'` | `'asc'` | Sort direction |

---

### DerivedViewInfo

Summary information about a defined view.

```typescript
interface DerivedViewInfo {
  readonly name: string;
  readonly from: Record<string, string>;
  readonly reactive: boolean;
  readonly resultCount: number;
}
```

| Property | Type | Description |
|----------|------|-------------|
| `name` | `string` | View name |
| `from` | `Record<string, string>` | Alias → source mapping |
| `reactive` | `boolean` | Whether the view is reactive |
| `resultCount` | `number` | Current number of materialized result rows |

---

### DerivedViewExplanation

Structural explanation of a view's derivation pipeline.

```typescript
interface DerivedViewExplanation {
  readonly name: string;
  readonly sources: Record<string, string>;
  readonly joins: Record<string, string>;
  readonly filters: Record<string, unknown>;
  readonly groupBy: readonly string[];
  readonly select: Record<string, string | Expression>;
  readonly dependencies: readonly string[];
}
```

| Property | Type | Description |
|----------|------|-------------|
| `name` | `string` | View name |
| `sources` | `Record<string, string>` | Alias → source mapping |
| `joins` | `Record<string, string>` | Join conditions (empty object if no joins) |
| `filters` | `Record<string, unknown>` | Where conditions (empty object if no filters) |
| `groupBy` | `readonly string[]` | GroupBy fields (empty array if no grouping) |
| `select` | `Record<string, string \| Expression>` | Output field definitions |
| `dependencies` | `readonly string[]` | Names of views this view depends on (from `@viewName` references) |

---

## Where Filter Operators

The `where` clause supports alias-prefixed field names with the following operators:

| Operator | Description | Example |
|----------|-------------|---------|
| *(direct value)* | Equality | `{ 'o.status': 'confirmed' }` |
| `$eq` | Equality (explicit) | `{ 'o.status': { $eq: 'confirmed' } }` |
| `$neq` | Not equal | `{ 'o.status': { $neq: 'cancelled' } }` |
| `$gt` | Greater than (numeric) | `{ 'p.price': { $gt: 100 } }` |
| `$gte` | Greater than or equal | `{ 'p.price': { $gte: 100 } }` |
| `$lt` | Less than (numeric) | `{ 'p.price': { $lt: 50 } }` |
| `$lte` | Less than or equal | `{ 'p.price': { $lte: 50 } }` |
| `$in` | Value in array | `{ 'o.status': { $in: ['confirmed', 'shipped'] } }` |
| `$nin` | Value not in array | `{ 'o.status': { $nin: ['cancelled'] } }` |
| `$exists` | Field exists (not null/undefined) | `{ 'p.description': { $exists: true } }` |
| `$between` | Value between [min, max] | `{ 'p.price': { $between: [10, 100] } }` |
| `$contains` | String contains (case-insensitive) | `{ 'p.name': { $contains: 'widget' } }` |
| `$startsWith` | String starts with | `{ 'p.name': { $startsWith: 'Pro' } }` |
| `$endsWith` | String ends with | `{ 'p.sku': { $endsWith: '-XL' } }` |

**Logical operators** can be used at the top level of the `where` clause:

| Operator | Description | Example |
|----------|-------------|---------|
| `$or` | Logical OR | `{ $or: [{ 'p.price': { $gt: 100 } }, { 'p.featured': true }] }` |
| `$and` | Logical AND | `{ $and: [{ 'p.price': { $gt: 50 } }, { 'p.price': { $lt: 200 } }] }` |

---

## Reactivity

### How Reactive Views Work

When `reactive: true` is set, the `ViewManager` subscribes to `bucket.<name>.*` events on each source bucket. When a record is inserted, updated, or deleted, the view attempts incremental delta application first, and falls back to full recomputation if incremental handling is not possible.

### Incremental Strategies

The materialization strategy is selected automatically based on the view definition:

| Condition | Strategy | Description |
|-----------|----------|-------------|
| Single source, no groupBy, no view refs | `incremental-simple` | Maintains source key → output record index |
| Multiple sources, no groupBy, no view refs | `incremental-join` | Maintains per-alias join indexes and composite result index |
| Single source, groupBy, no view refs | `incremental-aggregate` | Maintains per-group state, recomputes only affected groups |
| View-to-view references, or groupBy with multiple sources | `full` | Full recomputation on every change |

### Cascade Refresh

When a view's results change, any views that reference it via `@viewName` are automatically refreshed.

---

## See Also

- [View Compiler](./08-view-compiler.md) — `compileView()` and `CompiledViewFn`
- [View Materializer](./09-view-materializer.md) — per-view materialization and subscriber management
- [View States](./10-view-states.md) — `SimpleViewState`, `JoinViewState`, `AggregateViewState`
- [Expression Evaluator](./02-expression-evaluator.md) — expression evaluation engine
- [Operators](./03-operators.md) — aggregate operators (`$sum`, `$avg`, `$count`, etc.)
- [Logic](./01-logic.md) — `logic.defineView()` convenience method
- [Errors](./14-errors.md) — `ViewError`, `CyclicViewDependencyError`
- **Source:** [`src/views/view-manager.ts`](../../src/views/view-manager.ts), [`src/views/types.ts`](../../src/views/types.ts)
