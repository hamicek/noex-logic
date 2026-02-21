# View States

> Internal state classes for incremental view materialization — maintain indexes that enable efficient delta application without full recomputation.

## Import

```typescript
import {
  SimpleViewState,
  JoinIndex,
  JoinViewState,
  AggregateViewState,
} from '@hamicek/noex-logic';
```

These classes are typically created and managed by [`ViewManager`](./07-view-manager.md) internally. Direct usage is only needed for advanced scenarios.

---

## SimpleViewState

Maintains a `sourceKey → output record` index for single-source views without groupBy. Used by the `incremental-simple` strategy.

### Constructor

```typescript
new SimpleViewState(alias: string, keyField: string)
```

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| alias | `string` | yes | View alias for this source |
| keyField | `string` | yes | Key field name from the bucket schema |

### Properties

| Property | Type | Description |
|----------|------|-------------|
| `alias` | `string` | View alias (read-only) |
| `keyField` | `string` | Key field name (read-only) |
| `size` | `number` | Number of cached results |

### Methods

#### state.addResult()

```typescript
addResult(key: unknown, result: Record<string, unknown>): void
```

Adds or updates the cached output record for a source key.

---

#### state.removeResult()

```typescript
removeResult(key: unknown): boolean
```

Removes the cached result for a source key.

**Returns:** `boolean` — `true` if the key existed, `false` otherwise

---

#### state.allResults()

```typescript
allResults(): Record<string, unknown>[]
```

Returns all cached output records as an array.

**Returns:** `Record<string, unknown>[]`

---

#### state.clear()

```typescript
clear(): void
```

Clears all cached results.

---

## JoinIndex

Hash index for one side of a join. Maintains bidirectional lookup: `joinValue → sourceKeys` and `sourceKey → record`, enabling O(1) removal by source key.

### Constructor

```typescript
new JoinIndex(alias: string, joinField: string, sourceKeyField: string)
```

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| alias | `string` | yes | Alias of the indexed records |
| joinField | `string` | yes | Field used for join lookups |
| sourceKeyField | `string` | yes | Field containing the source record key |

### Properties

| Property | Type | Description |
|----------|------|-------------|
| `alias` | `string` | Alias of indexed records (read-only) |
| `joinField` | `string` | Field used for join lookups (read-only) |
| `sourceKeyField` | `string` | Source key field name (read-only) |
| `size` | `number` | Number of indexed records |

### Methods

#### index.buildFrom()

```typescript
buildFrom(records: readonly Record<string, unknown>[]): void
```

Populates the index from a full set of records. Clears the existing index first.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| records | `readonly Record<string, unknown>[]` | yes | Records to index |

---

#### index.addRecord()

```typescript
addRecord(record: Record<string, unknown>): void
```

Adds a single record to the index. Indexes by both the join field and the source key field.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| record | `Record<string, unknown>` | yes | Record to add |

---

#### index.removeRecord()

```typescript
removeRecord(sourceKey: unknown): Record<string, unknown> | undefined
```

Removes a record by its source key. Cleans up both the join value and source key indexes.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| sourceKey | `unknown` | yes | Source key of the record to remove |

**Returns:** `Record<string, unknown> | undefined` — the removed record, or `undefined` if not found

---

#### index.getRecord()

```typescript
getRecord(sourceKey: unknown): Record<string, unknown> | undefined
```

Gets a record by its source key.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| sourceKey | `unknown` | yes | Source key to look up |

**Returns:** `Record<string, unknown> | undefined`

---

#### index.lookup()

```typescript
lookup(joinValue: unknown): Record<string, unknown>[]
```

Returns all records matching a join field value. Used during join expansion to find matching rows.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| joinValue | `unknown` | yes | Value to match against the join field |

**Returns:** `Record<string, unknown>[]` — matching records (empty array if no matches)

---

#### index.allRecords()

```typescript
allRecords(): Record<string, unknown>[]
```

Returns all indexed records. Used for cross joins (when no join condition matches).

**Returns:** `Record<string, unknown>[]`

---

## JoinViewState

Maintains join indexes and a composite result index for multi-source views without groupBy. Enables incremental delta application for the `incremental-join` strategy.

### Constructor

```typescript
new JoinViewState(
  definition: DerivedViewDefinition,
  indexes: ReadonlyMap<string, JoinIndex>,
)
```

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| definition | [`DerivedViewDefinition`](./07-view-manager.md#derivedviewdefinition) | yes | View definition |
| indexes | `ReadonlyMap<string, JoinIndex>` | yes | Per-alias join indexes |

### Properties

| Property | Type | Description |
|----------|------|-------------|
| `size` | `number` | Number of joined result rows |

### Methods

#### state.buildFrom()

```typescript
buildFrom(
  sources: Readonly<Record<string, readonly Record<string, unknown>[]>>,
  evaluator: ExpressionEvaluator,
): void
```

Populates all join indexes and builds the initial set of joined results from source data. Clears existing state first.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| sources | `Record<string, readonly Record<string, unknown>[]>` | yes | Alias → source records |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator for select |

---

#### state.applyDelta()

```typescript
applyDelta(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean
```

Applies a single delta incrementally. Handles insert, delete, and update operations:

- **Delete:** Removes from the join index, then removes all composite results referencing the deleted record.
- **Insert:** Adds to the join index, then expands joins against other aliases to produce new result rows.
- **Update:** Performs a delete followed by an insert.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| delta | [`ViewDelta`](./09-view-materializer.md#viewdelta) | yes | Change event |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator |

**Returns:** `boolean` — `true` if handled, `false` if the delta's alias has no index

---

#### state.allResults()

```typescript
allResults(): Record<string, unknown>[]
```

Returns all joined result rows.

**Returns:** `Record<string, unknown>[]`

---

#### state.clear()

```typescript
clear(): void
```

Clears all join indexes and result state.

---

### Composite Keys

`JoinViewState` tracks joined results using composite keys in the format `alias1:key1+alias2:key2+...`. This enables efficient cleanup when a source record is deleted — all composite results referencing that record are removed in O(k) time where k is the number of affected composites.

---

## AggregateViewState

Maintains per-group state for incremental aggregation of single-source views with `groupBy`. Used by the `incremental-aggregate` strategy.

### Constructor

```typescript
new AggregateViewState(
  alias: string,
  keyField: string,
  groupByFields: readonly string[],
  definition: DerivedViewDefinition,
)
```

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| alias | `string` | yes | Source alias |
| keyField | `string` | yes | Key field name from the bucket schema |
| groupByFields | `readonly string[]` | yes | Fields to group by (in `'alias.field'` format) |
| definition | [`DerivedViewDefinition`](./07-view-manager.md#derivedviewdefinition) | yes | View definition |

### Properties

| Property | Type | Description |
|----------|------|-------------|
| `alias` | `string` | Source alias (read-only) |
| `keyField` | `string` | Key field name (read-only) |
| `size` | `number` | Number of aggregate groups |

### Internal State

The aggregate state tracks four maps internally:

| Map | Key → Value | Purpose |
|-----|-------------|---------|
| Source rows | `sourceKey → Record` | Cache of source records |
| Source-to-group | `sourceKey → groupKey` | Group membership for each source record |
| Group members | `groupKey → Set<sourceKey>` | Which source records belong to each group |
| Group results | `groupKey → Record` | Computed aggregate output per group |

### Methods

#### state.buildFrom()

```typescript
buildFrom(
  sourceRecords: readonly Record<string, unknown>[],
  evaluator: ExpressionEvaluator,
): void
```

Builds the aggregate state from source records. Applies `where` filters, groups records, and computes output for each group. Clears existing state first.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| sourceRecords | `readonly Record<string, unknown>[]` | yes | Source records |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator |

---

#### state.applyDelta()

```typescript
applyDelta(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean
```

Applies a delta incrementally. Only recomputes the affected group(s):

- **Insert:** Applies filter; if passes, computes group key, adds to group, recomputes group output.
- **Delete:** Removes from group; if group becomes empty, deletes group result; otherwise recomputes.
- **Update:** Removes from old group, applies filter to new record, adds to new group if passes. Recomputes both old and new groups if different.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| delta | [`ViewDelta`](./09-view-materializer.md#viewdelta) | yes | Change event |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator |

**Returns:** `boolean` — always `true` (aggregate deltas are always handled)

---

#### state.allResults()

```typescript
allResults(): Record<string, unknown>[]
```

Returns computed results for all groups.

**Returns:** `Record<string, unknown>[]`

---

#### state.clear()

```typescript
clear(): void
```

Clears all state maps.

---

## Strategy Selection

### selectStrategy()

```typescript
import { selectStrategy } from '@hamicek/noex-logic';
import type { ViewStrategy } from '@hamicek/noex-logic';
```

```typescript
selectStrategy(def: DerivedViewDefinition): ViewStrategy
```

Selects the optimal materialization strategy for a view definition.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| def | [`DerivedViewDefinition`](./07-view-manager.md#derivedviewdefinition) | yes | View definition |

**Returns:** [`ViewStrategy`](#viewstrategy)

**Decision table:**

| View References | GroupBy | Sources | Strategy |
|-----------------|---------|---------|----------|
| yes | — | — | `'full'` |
| no | yes | > 1 | `'full'` |
| no | yes | 1 | `'incremental-aggregate'` |
| no | no | > 1 | `'incremental-join'` |
| no | no | 1 | `'incremental-simple'` |

---

### ViewStrategy

```typescript
type ViewStrategy =
  | 'full'
  | 'incremental-simple'
  | 'incremental-join'
  | 'incremental-aggregate'
```

| Value | Description |
|-------|-------------|
| `'full'` | Full recomputation on every source change |
| `'incremental-simple'` | Single-source, key-indexed incremental updates |
| `'incremental-join'` | Multi-source, join-indexed incremental updates |
| `'incremental-aggregate'` | Single-source, per-group incremental aggregation |

---

## See Also

- [View Manager](./07-view-manager.md) — creates state objects based on selected strategy
- [View Materializer](./09-view-materializer.md) — uses state objects for incremental deltas
- [View Compiler](./08-view-compiler.md) — `compileView()` for full recomputation path
- **Source:** [`src/views/view-state.ts`](../../src/views/view-state.ts), [`src/views/join-index.ts`](../../src/views/join-index.ts), [`src/views/join-view-state.ts`](../../src/views/join-view-state.ts), [`src/views/aggregate-state.ts`](../../src/views/aggregate-state.ts), [`src/views/incremental-strategy.ts`](../../src/views/incremental-strategy.ts)
