# Computed Manager

> Manages automatic recalculation of computed fields on store buckets — computed fields are recalculated when source dependencies change, with inter-computed dependencies resolved via topological ordering.

## Import

```typescript
import { ComputedManager } from '@hamicek/noex-logic';

import type {
  ComputedFieldDefinition,
  ComputedFieldsConfig,
} from '@hamicek/noex-logic';
```

## Constructor

```typescript
new ComputedManager(store: Store, evaluator: ExpressionEvaluator)
```

Creates a new `ComputedManager` bound to a store and an expression evaluator.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| store | `Store` | yes | The noex-store instance to manage computed fields on |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator configured with operators |

**Example:**

```typescript
import { createEvaluator, ComputedManager } from '@hamicek/noex-logic';

const evaluator = createEvaluator();
const manager = new ComputedManager(store, evaluator);
```

---

## Instance Methods

### manager.define()

```typescript
define(config: ComputedFieldsConfig): Promise<void>
```

Defines computed fields for a bucket. Validates all expressions, checks for dependency cycles via topological sort, subscribes to bucket insert/update events, and recomputes all existing records in the bucket.

If the bucket already has computed fields defined, throws an error. Drop the existing definition first to redefine.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| config | [`ComputedFieldsConfig`](#computedfieldsconfig) | yes | Bucket name and field definitions |

**Returns:** `Promise<void>`

**Throws:**

- `Error` — computed fields already defined for the bucket
- `Error` — expression is invalid (from expression validator)
- [`CyclicDependencyError`](./06-dependency-graph.md#cyclicdependencyerror) — dependency cycle detected among computed fields

**Example:**

```typescript
await manager.define({
  bucket: 'orders',
  fields: {
    subtotal: {
      depends: ['quantity', 'unitPrice'],
      expr: { $multiply: ['$quantity', '$unitPrice'] },
    },
    total: {
      depends: ['subtotal', 'taxRate'],
      expr: { $multiply: ['$subtotal', { $add: [1, '$taxRate'] }] },
    },
  },
});
```

In this example, `subtotal` depends on two source fields (`quantity`, `unitPrice`) and `total` depends on a computed field (`subtotal`) and a source field (`taxRate`). Topological sorting ensures `subtotal` is computed before `total`.

---

### manager.drop()

```typescript
drop(bucket: string): boolean
```

Removes computed field definitions for a bucket. Detaches event listeners. Existing computed values remain on records — they are not deleted.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| bucket | `string` | yes | Bucket name to drop computed fields from |

**Returns:** `boolean` — `true` if the bucket had computed fields defined, `false` otherwise

**Example:**

```typescript
const dropped = manager.drop('orders');
// true — definition removed, listeners detached
```

---

### manager.get()

```typescript
get(bucket: string): ComputedFieldsConfig | undefined
```

Returns the computed field configuration for a specific bucket.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| bucket | `string` | yes | Bucket name |

**Returns:** `ComputedFieldsConfig | undefined`

**Example:**

```typescript
const config = manager.get('orders');
if (config) {
  console.log(Object.keys(config.fields)); // ['subtotal', 'total']
}
```

---

### manager.list()

```typescript
list(): ComputedFieldsConfig[]
```

Lists all computed field configurations currently defined.

**Returns:** `ComputedFieldsConfig[]` — array of all configurations (empty array if none defined)

**Example:**

```typescript
const configs = manager.list();
for (const config of configs) {
  console.log(config.bucket, Object.keys(config.fields));
}
```

---

### manager.settle()

```typescript
settle(): Promise<void>
```

Waits for all pending recomputations to complete. Repeatedly drains in-flight recomputation promises and calls `store.settle()` until no more pending operations exist.

Essential in tests to ensure computed values have been written to the store.

**Returns:** `Promise<void>`

**Example:**

```typescript
await store.bucket('orders').insert({
  id: '1', quantity: 5, unitPrice: 10, taxRate: 0.21,
});
await manager.settle();

const order = await store.bucket('orders').get('1');
// order.subtotal === 50
// order.total === 60.5
```

---

### manager.destroy()

```typescript
destroy(): Promise<void>
```

Cleans up all event listeners and internal state. After calling `destroy()`, the manager no longer reacts to store events. Data in the store is not affected.

**Returns:** `Promise<void>`

**Example:**

```typescript
await manager.destroy();
```

---

## Types

### ComputedFieldsConfig

Configuration for computed fields on a bucket.

```typescript
interface ComputedFieldsConfig {
  readonly bucket: string;
  readonly fields: Record<string, ComputedFieldDefinition>;
}
```

| Property | Type | Description |
|----------|------|-------------|
| `bucket` | `string` | Bucket name where computed fields apply |
| `fields` | `Record<string, ComputedFieldDefinition>` | Map from field name to its definition |

---

### ComputedFieldDefinition

Definition of a single computed field.

```typescript
interface ComputedFieldDefinition {
  readonly depends: readonly string[];
  readonly expr: Expression;
}
```

| Property | Type | Description |
|----------|------|-------------|
| `depends` | `readonly string[]` | Field names this computation depends on — can reference both source fields and other computed fields |
| `expr` | [`Expression`](./02-expression-evaluator.md#expression) | JSON expression tree to evaluate |

**Dependency types:**

- **Source fields** — fields that exist on the record (e.g., `quantity`, `unitPrice`). These trigger recomputation on change.
- **Computed fields** — other computed fields in the same definition. These determine topological ordering but do not independently trigger recomputation.

---

## Recomputation Behavior

### On Insert

When a record is inserted into a bucket with computed fields, all computed fields are calculated immediately (in topological order) and written back via `bucket.update()`.

### On Update

When a record is updated, the manager compares old and new values of **source** (non-computed) dependencies only. If at least one source field changed, all computed fields are recalculated. If only computed fields changed, no recomputation is triggered — this is what prevents infinite loops.

### Recomputation Pipeline

1. Build a virtual record starting with the actual record fields
2. For each computed field in topological order:
   - Evaluate the expression against the virtual record
   - Store the result in the virtual record (available to downstream computed fields)
3. Write all computed values to the store in a single `bucket.update()` call

### Error Handling

Individual recomputation errors are silently caught (best-effort approach). Validation and cycle errors during `define()` are thrown immediately.

---

## See Also

- [Dependency Graph](./06-dependency-graph.md) — `topologicalSort()` and `CyclicDependencyError`
- [Expression Evaluator](./02-expression-evaluator.md) — expression evaluation engine
- [Expression Validation](./04-expression-validation.md) — `validateExpression()` used during `define()`
- [Logic](./01-logic.md) — `logic.defineComputed()` convenience method
- **Source:** [`src/computed/computed-manager.ts`](../../src/computed/computed-manager.ts), [`src/computed/types.ts`](../../src/computed/types.ts)
