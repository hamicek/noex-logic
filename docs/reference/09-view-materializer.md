# View Materializer

> Manages materialization and subscriber notifications for a single derived view — caches results, applies incremental deltas, and notifies subscribers on change.

## Import

```typescript
import { ViewMaterializer } from '@hamicek/noex-logic';
```

## Constructor

```typescript
new ViewMaterializer(
  definition: DerivedViewDefinition,
  compiledFn: CompiledViewFn,
  viewState?: SimpleViewState,
  joinState?: JoinViewState,
  aggregateState?: AggregateViewState,
)
```

Creates a new `ViewMaterializer` for a single view. The optional state parameters enable incremental delta handling for the corresponding strategy.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| definition | [`DerivedViewDefinition`](./07-view-manager.md#derivedviewdefinition) | yes | The view definition |
| compiledFn | [`CompiledViewFn`](./08-view-compiler.md#compiledviewfn) | yes | Compiled view function |
| viewState | [`SimpleViewState`](./10-view-states.md#simpleviewstate) | no | State for `incremental-simple` strategy |
| joinState | [`JoinViewState`](./10-view-states.md#joinviewstate) | no | State for `incremental-join` strategy |
| aggregateState | [`AggregateViewState`](./10-view-states.md#aggregateviewstate) | no | State for `incremental-aggregate` strategy |

Typically created by `ViewManager` internally — direct construction is only needed for advanced use cases.

---

## Properties

### materializer.results

```typescript
get results(): readonly Record<string, unknown>[]
```

Current materialized results. Returns a read-only reference to the internal results array.

---

### materializer.definition

```typescript
get definition(): DerivedViewDefinition
```

The view definition this materializer was created with.

---

### materializer.subscriberCount

```typescript
get subscriberCount(): number
```

Number of active subscribers.

---

### materializer.viewState

```typescript
get viewState(): SimpleViewState | null
```

The `SimpleViewState` instance, or `null` if this view does not use the `incremental-simple` strategy.

---

### materializer.joinState

```typescript
get joinState(): JoinViewState | null
```

The `JoinViewState` instance, or `null` if this view does not use the `incremental-join` strategy.

---

### materializer.aggregateState

```typescript
get aggregateState(): AggregateViewState | null
```

The `AggregateViewState` instance, or `null` if this view does not use the `incremental-aggregate` strategy.

---

## Instance Methods

### materializer.execute()

```typescript
execute(
  sources: Readonly<Record<string, readonly Record<string, unknown>[]>>,
  evaluator: ExpressionEvaluator,
): void
```

Executes the compiled view function with the given source data. Updates the cached results and notifies all subscribers with a shallow copy of the new results.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| sources | `Record<string, readonly Record<string, unknown>[]>` | yes | Alias → source records mapping |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator |

---

### materializer.populateIndex()

```typescript
populateIndex(
  sourceRecords: readonly Record<string, unknown>[],
  evaluator: ExpressionEvaluator,
): void
```

Populates the `SimpleViewState` index from source records. Called after initial `execute()` and after full recompute fallback to keep the index in sync for subsequent incremental deltas. No-op if `viewState` is `null`.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| sourceRecords | `readonly Record<string, unknown>[]` | yes | Source records from the view's single source bucket |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator |

---

### materializer.populateJoinIndex()

```typescript
populateJoinIndex(
  sources: Readonly<Record<string, readonly Record<string, unknown>[]>>,
  evaluator: ExpressionEvaluator,
): void
```

Populates the `JoinViewState` from all source data. Called after initial `execute()` and after full recompute fallback. No-op if `joinState` is `null`.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| sources | `Record<string, readonly Record<string, unknown>[]>` | yes | Alias → source records mapping |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator |

---

### materializer.populateAggregateIndex()

```typescript
populateAggregateIndex(
  sourceRecords: readonly Record<string, unknown>[],
  evaluator: ExpressionEvaluator,
): void
```

Populates the `AggregateViewState` from source records. Called after initial `execute()` and after full recompute fallback. No-op if `aggregateState` is `null`.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| sourceRecords | `readonly Record<string, unknown>[]` | yes | Source records from the view's single source bucket |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator |

---

### materializer.applyDelta()

```typescript
applyDelta(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean
```

Applies a single delta incrementally. Delegates to the appropriate handler based on which state is present (`viewState`, `joinState`, or `aggregateState`). After successful delta application, rebuilds results from the index and notifies subscribers.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| delta | [`ViewDelta`](#viewdelta) | yes | The change event mapped to a view alias |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator |

**Returns:** `boolean` — `true` if the delta was handled incrementally, `false` to signal the caller should fall back to full recompute

---

### materializer.subscribe()

```typescript
subscribe(id: string, callback: (data: Record<string, unknown>[]) => void): void
```

Registers a subscriber. The callback receives a shallow copy of results whenever they change.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| id | `string` | yes | Unique subscriber identifier |
| callback | `(data: Record<string, unknown>[]) => void` | yes | Called with new results on change |

---

### materializer.unsubscribe()

```typescript
unsubscribe(id: string): boolean
```

Removes a subscriber by ID.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| id | `string` | yes | Subscriber identifier |

**Returns:** `boolean` — `true` if the subscriber existed, `false` otherwise

---

### materializer.destroy()

```typescript
destroy(): void
```

Cleans up all subscribers, discards cached results, and clears any incremental state indexes.

---

## Types

### ViewDelta

Represents a single change event mapped to a specific view alias. Built from a `BucketEvent` by resolving which alias the bucket corresponds to.

```typescript
interface ViewDelta {
  readonly type: 'inserted' | 'updated' | 'deleted';
  readonly bucket: string;
  readonly alias: string;
  readonly key: unknown;
  readonly record: Record<string, unknown>;
  readonly oldRecord?: Record<string, unknown>;
}
```

| Property | Type | Description |
|----------|------|-------------|
| `type` | `'inserted' \| 'updated' \| 'deleted'` | Type of change |
| `bucket` | `string` | Source bucket name |
| `alias` | `string` | View alias this delta applies to |
| `key` | `unknown` | Record key |
| `record` | `Record<string, unknown>` | New/current record (for insert/update) or deleted record |
| `oldRecord` | `Record<string, unknown>` | Previous record (only for `'updated'` type) |

---

## See Also

- [View Manager](./07-view-manager.md) — creates and manages materializers
- [View Compiler](./08-view-compiler.md) — `compileView()` produces the `CompiledViewFn`
- [View States](./10-view-states.md) — incremental state classes
- **Source:** [`src/views/view-materializer.ts`](../../src/views/view-materializer.ts)
