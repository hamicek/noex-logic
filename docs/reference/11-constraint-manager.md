# Constraint Manager

> Manages integrity constraints on store buckets — constraints are boolean expressions evaluated against records before mutations, supporting both record-scope (single record) and group-scope (aggregated) validation.

## Import

```typescript
import { ConstraintManager, ConstraintViolationError } from '@hamicek/noex-logic';

import type { ConstraintDefinition } from '@hamicek/noex-logic';
```

## Constructor

```typescript
new ConstraintManager(store: Store, evaluator: ExpressionEvaluator)
```

Creates a new `ConstraintManager` bound to a store and an expression evaluator.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| store | `Store` | yes | The noex-store instance used to fetch records for group-scope validation |
| evaluator | `ExpressionEvaluator` | yes | Expression evaluator configured with operators |

**Example:**

```typescript
import { createEvaluator, ConstraintManager } from '@hamicek/noex-logic';

const evaluator = createEvaluator();
const manager = new ConstraintManager(store, evaluator);
```

---

## Instance Methods

### manager.define()

```typescript
define(constraint: ConstraintDefinition): void
```

Defines a new constraint. Validates the expression, checks that group-scope constraints include a `groupBy` field, and registers the constraint for its target bucket.

If a constraint with the same name already exists, throws an error. Drop the existing constraint first to redefine.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| constraint | [`ConstraintDefinition`](#constraintdefinition) | yes | The constraint to define |

**Returns:** `void`

**Throws:**

- `Error` — constraint with the same name already exists
- `Error` — expression is invalid (from expression validator)
- `Error` — scope is `'group'` but no `groupBy` field provided

**Example:**

```typescript
// Record-scope: each order must have a positive total
manager.define({
  name: 'positive-total',
  on: 'orders',
  expr: { $gt: ['$total', 0] },
  message: 'Order total must be positive',
});

// Group-scope: max 5 items per category
manager.define({
  name: 'max-items-per-category',
  on: 'items',
  expr: { $lte: ['$count', 5] },
  message: 'Maximum 5 items per category',
  scope: 'group',
  groupBy: 'category',
});
```

---

### manager.drop()

```typescript
drop(name: string): boolean
```

Removes a constraint by name. Cleans up the bucket index entry.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Constraint name to remove |

**Returns:** `boolean` — `true` if the constraint existed and was removed, `false` otherwise

**Example:**

```typescript
const dropped = manager.drop('positive-total');
// true — constraint removed
```

---

### manager.get()

```typescript
get(name: string): ConstraintDefinition | undefined
```

Returns a specific constraint definition by name.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Constraint name |

**Returns:** `ConstraintDefinition | undefined`

**Example:**

```typescript
const constraint = manager.get('positive-total');
if (constraint) {
  console.log(constraint.on); // 'orders'
}
```

---

### manager.list()

```typescript
list(): ConstraintDefinition[]
```

Lists all defined constraint definitions.

**Returns:** `ConstraintDefinition[]` — array of all definitions (empty array if none defined)

**Example:**

```typescript
const constraints = manager.list();
for (const c of constraints) {
  console.log(c.name, c.on, c.scope ?? 'record');
}
```

---

### manager.validate()

```typescript
validate(
  bucket: string,
  record: Record<string, unknown>,
  operation: 'insert' | 'update' | 'delete',
): void
```

Validates a record against all **record-scope** constraints for the given bucket. Evaluates each applicable constraint's expression with the record as context. Throws on the first violation.

Only constraints whose `operations` list includes the given operation are evaluated. Constraints with `scope: 'group'` are skipped — use [`validateGroup()`](#managervalidategroup) for those.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| bucket | `string` | yes | Bucket name |
| record | `Record<string, unknown>` | yes | The record to validate |
| operation | `'insert' \| 'update' \| 'delete'` | yes | The operation being performed |

**Returns:** `void`

**Throws:**

- [`ConstraintViolationError`](#constraintviolationerror) — a constraint expression evaluated to a falsy value

**Example:**

```typescript
manager.define({
  name: 'positive-price',
  on: 'products',
  expr: { $gt: ['$price', 0] },
  message: 'Price must be positive',
});

// Passes — price is 10
manager.validate('products', { id: '1', price: 10 }, 'insert');

// Throws ConstraintViolationError: "Price must be positive"
manager.validate('products', { id: '2', price: -5 }, 'insert');
```

---

### manager.validateGroup()

```typescript
async validateGroup(
  bucket: string,
  record: Record<string, unknown>,
  operation: 'insert' | 'update' | 'delete',
): Promise<void>
```

Validates a record against all **group-scope** constraints for the given bucket. Fetches existing records from the store, builds the group (records sharing the same `groupBy` field value), includes/replaces/removes the current record based on operation, and evaluates the constraint expression with aggregation variables.

Only constraints whose `operations` list includes the given operation are evaluated. Constraints with `scope: 'record'` are skipped — use [`validate()`](#managervalidate) for those.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| bucket | `string` | yes | Bucket name |
| record | `Record<string, unknown>` | yes | The record being inserted/updated/deleted |
| operation | `'insert' \| 'update' \| 'delete'` | yes | The operation being performed |

**Returns:** `Promise<void>`

**Throws:**

- [`ConstraintViolationError`](#constraintviolationerror) — a constraint expression evaluated to a falsy value

**Example:**

```typescript
manager.define({
  name: 'balanced-transactions',
  on: 'transactions',
  expr: { $eq: [{ $sum: ['$group', 'amount'] }, 0] },
  message: 'Transactions in group must balance to zero',
  scope: 'group',
  groupBy: 'accountId',
});

// First transaction: +100 for account A1
await manager.validateGroup(
  'transactions',
  { id: 't1', accountId: 'A1', amount: 100 },
  'insert',
);
// Throws — group sums to 100, not 0

// Inserting a balancing -100 transaction alongside existing +100
await manager.validateGroup(
  'transactions',
  { id: 't2', accountId: 'A1', amount: -100 },
  'insert',
);
// Passes — group sums to 0
```

---

### manager.destroy()

```typescript
destroy(): void
```

Removes all constraints and cleans up internal state. After calling `destroy()`, the manager holds no constraint definitions.

**Returns:** `void`

**Example:**

```typescript
manager.destroy();
```

---

## Types

### ConstraintDefinition

Definition of an integrity constraint on a bucket.

```typescript
interface ConstraintDefinition {
  readonly name: string;
  readonly on: string;
  readonly expr: Expression;
  readonly message: string;
  readonly scope?: 'record' | 'group';
  readonly groupBy?: string;
  readonly operations?: readonly ('insert' | 'update' | 'delete')[];
}
```

| Property | Type | Description |
|----------|------|-------------|
| `name` | `string` | Unique constraint name |
| `on` | `string` | Bucket the constraint applies to |
| `expr` | [`Expression`](./02-expression-evaluator.md#expression) | Expression that must evaluate to `true` for the record/group to be valid |
| `message` | `string` | Error message returned on constraint violation |
| `scope` | `'record' \| 'group'` | Validation scope. Default: `'record'` |
| `groupBy` | `string` | Field to group records by. Required when `scope` is `'group'` |
| `operations` | `readonly ('insert' \| 'update' \| 'delete')[]` | Operations that trigger this constraint. Default: `['insert', 'update']` |

**Scope types:**

- **`'record'`** (default) — the expression is evaluated with the individual record as context. Field references like `$price` resolve against the record's fields.
- **`'group'`** — the expression is evaluated over a group of records sharing the same `groupBy` field value. The evaluation context provides `$group` (the record array) and `$count` (the group size) as variables.

---

### ConstraintViolationError

Error thrown when a constraint is violated during validation.

```typescript
class ConstraintViolationError extends Error {
  readonly constraintName: string;

  constructor(constraintName: string, message: string);
}
```

| Property | Type | Description |
|----------|------|-------------|
| `constraintName` | `string` | Name of the violated constraint |
| `name` | `string` | Always `'ConstraintViolationError'` |
| `message` | `string` | The violation message from the constraint definition |

**Example:**

```typescript
try {
  manager.validate('products', { id: '1', price: -5 }, 'insert');
} catch (err) {
  if (err instanceof ConstraintViolationError) {
    console.log(err.constraintName); // 'positive-price'
    console.log(err.message);        // 'Price must be positive'
  }
}
```

---

## Group Validation Behavior

### Group Building

When `validateGroup()` is called, the manager:

1. Reads all records from the bucket
2. Filters to records matching the `groupBy` field value of the incoming record
3. Replaces the existing record (matched by key field) with the incoming record, or adds it as new
4. For `'delete'` operations, excludes the record from the group instead of adding it

### Aggregation Context

Group-scope expressions receive two variables in the evaluation context:

| Variable | Type | Description |
|----------|------|-------------|
| `$group` | `Record<string, unknown>[]` | Array of records in the group |
| `$count` | `number` | Number of records in the group |

Individual field aggregates (`$sum`, `$avg`, `$min`, `$max`) receive the group via `$group` and operate over a specific field. For example, `{ $sum: ['$group', 'amount'] }` sums the `amount` field across all records in the group.

### Operation Defaults

Constraints apply to `insert` and `update` operations by default. To include `delete` or to restrict to specific operations, set the `operations` field explicitly:

```typescript
// Only validate on insert
manager.define({
  name: 'insert-only-check',
  on: 'items',
  expr: { $gt: ['$quantity', 0] },
  message: 'Initial quantity must be positive',
  operations: ['insert'],
});

// Validate on all operations including delete
manager.define({
  name: 'group-balance',
  on: 'ledger',
  expr: { $eq: [{ $sum: ['$group', 'amount'] }, 0] },
  message: 'Ledger must balance',
  scope: 'group',
  groupBy: 'accountId',
  operations: ['insert', 'update', 'delete'],
});
```

---

## See Also

- [Expression Evaluator](./02-expression-evaluator.md) — expression evaluation engine
- [Operators](./03-operators.md) — built-in operators (`$gt`, `$sum`, `$eq`, etc.)
- [Expression Validation](./04-expression-validation.md) — `validateExpression()` used during `define()`
- [Logic](./01-logic.md) — `logic.defineConstraint()` convenience method
- [Errors](./14-errors.md) — `ConstraintViolationError` details
- **Source:** [`src/constraints/constraint-manager.ts`](../../src/constraints/constraint-manager.ts), [`src/constraints/types.ts`](../../src/constraints/types.ts)
