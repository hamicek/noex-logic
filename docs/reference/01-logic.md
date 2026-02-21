# Logic

> Main orchestrator for the declarative logic layer — computed fields, derived views, and integrity constraints powered by a shared expression evaluator.

## Import

```typescript
import { Logic } from '@hamicek/noex-logic';
import type { LogicConfig } from '@hamicek/noex-logic';
```

## Factory

### Logic.start()

```typescript
static async start(config: LogicConfig): Promise<Logic>
```

Creates and starts a new Logic instance. Internally creates an `ExpressionEvaluator` with all built-in operators, and initializes `ComputedManager`, `ViewManager`, and `ConstraintManager`.

If a persistence adapter is provided, previously saved definitions are automatically restored in this order: constraints first (so validation is active before any mutations), then computed fields, then views (which may reference computed values).

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| config | [`LogicConfig`](#logicconfig) | yes | Store instance and optional persistence adapter |

**Returns:** `Promise<Logic>` — a fully initialized Logic instance

**Example:**

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

const store = await Store.start();
const logic = await Logic.start({ store });

// With persistence
const logic = await Logic.start({
  store,
  persistence: myStorageAdapter,
});
```

---

## Computed Fields

### logic.defineComputed()

```typescript
async defineComputed(
  bucket: string,
  fields: Record<string, ComputedFieldDefinition>,
): Promise<void>
```

Defines computed fields for a bucket. Each field has an expression that is automatically evaluated and updated whenever its dependencies change. If persistence is configured, the definition is saved.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| bucket | `string` | yes | Target bucket name |
| fields | `Record<string, ComputedFieldDefinition>` | yes | Map of field name → definition with `depends` and `expr` |

**Returns:** `Promise<void>`

**Example:**

```typescript
await logic.defineComputed('orders', {
  total: {
    depends: ['price', 'quantity'],
    expr: { $multiply: [{ $field: 'price' }, { $field: 'quantity' }] },
  },
  discountedTotal: {
    depends: ['total', 'discount'],
    expr: { $subtract: [{ $field: 'total' }, { $field: 'discount' }] },
  },
});
```

---

### logic.dropComputed()

```typescript
async dropComputed(bucket: string): Promise<boolean>
```

Removes computed field definitions for a bucket. If persistence is configured, the saved definition is deleted.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| bucket | `string` | yes | Bucket name |

**Returns:** `Promise<boolean>` — `true` if the definition was found and removed

---

### logic.getComputed()

```typescript
getComputed(bucket: string): ComputedFieldsConfig | undefined
```

Returns the computed fields configuration for a bucket, or `undefined` if none is defined.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| bucket | `string` | yes | Bucket name |

**Returns:** `ComputedFieldsConfig | undefined`

---

### logic.listComputed()

```typescript
listComputed(): ComputedFieldsConfig[]
```

Returns all computed field configurations across all buckets.

**Returns:** `ComputedFieldsConfig[]`

---

## Derived Views

### logic.defineView()

```typescript
async defineView(definition: DerivedViewDefinition): Promise<void>
```

Defines a derived view. Views are virtual tables computed from one or more source buckets using joins, filters, grouping, and aggregation. If `reactive: true`, the view automatically updates when source data changes. If persistence is configured, the definition is saved.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| definition | [`DerivedViewDefinition`](#derivedviewdefinition) | yes | Complete view definition |

**Returns:** `Promise<void>`

**Example:**

```typescript
await logic.defineView({
  name: 'orderSummary',
  from: { o: 'orders' },
  where: { $gt: [{ $field: 'o.total' }, 0] },
  groupBy: 'o.status',
  select: {
    status: { $field: 'o.status' },
    count: { $count: '*' },
    totalRevenue: { $sum: { $field: 'o.total' } },
  },
  reactive: true,
  orderBy: [{ field: 'totalRevenue', direction: 'desc' }],
});
```

---

### logic.dropView()

```typescript
async dropView(name: string): Promise<boolean>
```

Removes a derived view. If persistence is configured, the saved definition is deleted.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | View name |

**Returns:** `Promise<boolean>` — `true` if the view was found and removed

---

### logic.queryView()

```typescript
queryView(name: string): Record<string, unknown>[]
```

Returns the current materialized results of a derived view.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | View name |

**Returns:** `Record<string, unknown>[]` — array of result rows

**Throws:** `ViewError` if the view does not exist

**Example:**

```typescript
const rows = logic.queryView('orderSummary');
// [{ status: 'shipped', count: 42, totalRevenue: 12500 }, ...]
```

---

### logic.subscribeView()

```typescript
subscribeView(
  name: string,
  callback: (data: Record<string, unknown>[]) => void,
): () => void
```

Subscribes to a reactive derived view. The callback fires whenever the view results change. Only works with views defined with `reactive: true`.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | View name |
| callback | `(data: Record<string, unknown>[]) => void` | yes | Called with updated results |

**Returns:** `() => void` — synchronous unsubscribe function

**Example:**

```typescript
const unsubscribe = logic.subscribeView('orderSummary', (rows) => {
  console.log('View updated:', rows.length, 'rows');
});

// Later: stop listening
unsubscribe();
```

---

### logic.explainView()

```typescript
explainView(name: string): DerivedViewExplanation
```

Returns diagnostic information about a view — its sources, joins, filters, grouping, select expressions, and dependency chain.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | View name |

**Returns:** [`DerivedViewExplanation`](#derivedviewexplanation)

**Throws:** `ViewError` if the view does not exist

---

### logic.listViews()

```typescript
listViews(): DerivedViewInfo[]
```

Returns summary information about all defined views.

**Returns:** [`DerivedViewInfo[]`](#derivedviewinfo)

---

## Constraints

### logic.defineConstraint()

```typescript
async defineConstraint(constraint: ConstraintDefinition): Promise<void>
```

Defines an integrity constraint on a bucket. Constraints validate records using expressions before mutations are applied. If persistence is configured, the definition is saved.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| constraint | [`ConstraintDefinition`](#constraintdefinition) | yes | Constraint definition |

**Returns:** `Promise<void>`

**Example:**

```typescript
// Record-scope: validates each record individually
await logic.defineConstraint({
  name: 'positive-price',
  on: 'products',
  expr: { $gt: [{ $field: 'price' }, 0] },
  message: 'Price must be positive',
  operations: ['insert', 'update'],
});

// Group-scope: validates across all records in the bucket
await logic.defineConstraint({
  name: 'unique-email-per-org',
  on: 'users',
  expr: { $lte: [{ $count: '*' }, 1] },
  message: 'Email must be unique within organization',
  scope: 'group',
  groupBy: 'email',
  operations: ['insert', 'update'],
});
```

---

### logic.dropConstraint()

```typescript
async dropConstraint(name: string): Promise<boolean>
```

Removes a constraint. If persistence is configured, the saved definition is deleted.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Constraint name |

**Returns:** `Promise<boolean>` — `true` if the constraint was found and removed

---

### logic.getConstraint()

```typescript
getConstraint(name: string): ConstraintDefinition | undefined
```

Returns a constraint definition by name, or `undefined` if not found.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Constraint name |

**Returns:** `ConstraintDefinition | undefined`

---

### logic.listConstraints()

```typescript
listConstraints(): ConstraintDefinition[]
```

Returns all defined constraints.

**Returns:** `ConstraintDefinition[]`

---

### logic.validateRecord()

```typescript
validateRecord(
  bucket: string,
  record: Record<string, unknown>,
  operation: 'insert' | 'update' | 'delete',
): void
```

Validates a record against all **record-scope** constraints for the bucket. This is a synchronous check that evaluates the constraint expression against the given record.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| bucket | `string` | yes | Bucket name |
| record | `Record<string, unknown>` | yes | Record to validate |
| operation | `'insert' \| 'update' \| 'delete'` | yes | The mutation operation being performed |

**Returns:** `void`

**Throws:** `ConstraintViolationError` if any constraint is violated

**Example:**

```typescript
try {
  logic.validateRecord('products', { name: 'Widget', price: -5 }, 'insert');
} catch (err) {
  if (err instanceof ConstraintViolationError) {
    console.log(err.message);          // "Price must be positive"
    console.log(err.constraintName);   // "positive-price"
  }
}
```

---

### logic.validateGroup()

```typescript
async validateGroup(
  bucket: string,
  record: Record<string, unknown>,
  operation: 'insert' | 'update' | 'delete',
): Promise<void>
```

Validates a record against all **group-scope** constraints for the bucket. This is an async check because it may need to query other records in the bucket (e.g., for uniqueness constraints).

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| bucket | `string` | yes | Bucket name |
| record | `Record<string, unknown>` | yes | Record to validate |
| operation | `'insert' \| 'update' \| 'delete'` | yes | The mutation operation being performed |

**Returns:** `Promise<void>`

**Throws:** `ConstraintViolationError` if any constraint is violated

---

## Expression Utilities

### logic.evaluateExpression()

```typescript
evaluateExpression(expr: Expression, ctx: EvalContext): unknown
```

Evaluates an expression in the given context using the Logic instance's built-in evaluator. Useful for one-off evaluations outside of computed fields or views.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| expr | `Expression` | yes | Expression to evaluate |
| ctx | `EvalContext` | yes | Context with `record` and optional `vars` |

**Returns:** `unknown` — the result of the expression

**Throws:** `ExpressionError` if evaluation fails (e.g., unknown operator)

**Example:**

```typescript
const result = logic.evaluateExpression(
  { $add: [{ $field: 'price' }, { $field: 'tax' }] },
  { record: { price: 100, tax: 21 } },
);
// result === 121
```

---

### logic.validateExpression()

```typescript
validateExpression(expr: Expression): ValidationResult
```

Validates an expression tree without evaluating it. Checks for unknown operators, argument counts, and maximum nesting depth (default 50).

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| expr | `Expression` | yes | Expression to validate |

**Returns:** [`ValidationResult`](#validationresult) — `{ valid, errors, referencedFields }`

**Example:**

```typescript
const result = logic.validateExpression({
  $add: [{ $field: 'price' }, { $field: 'tax' }],
});

console.log(result.valid);            // true
console.log(result.referencedFields); // Set { 'price', 'tax' }
```

---

## Lifecycle

### logic.settle()

```typescript
async settle(): Promise<void>
```

Waits for all pending computed field recomputations and view refreshes to complete. Essential in tests to ensure all reactive updates have been processed before asserting.

**Example:**

```typescript
await store.bucket('orders').insert({ price: 10, quantity: 5 });
await logic.settle(); // computed 'total' field is now updated
```

---

### logic.destroy()

```typescript
async destroy(): Promise<void>
```

Destroys the Logic instance — cleans up all managers, removes event listeners, and releases resources. After calling `destroy()`, the instance should not be used.

**Example:**

```typescript
await logic.destroy();
```

---

## Types

### LogicConfig

Configuration object passed to `Logic.start()`.

```typescript
interface LogicConfig {
  readonly store: Store;
  readonly persistence?: StorageAdapter;
}
```

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `store` | `Store` | yes | noex-store instance — required dependency |
| `persistence` | `StorageAdapter` | no | Storage adapter for persisting logic definitions across restarts |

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
| `depends` | `readonly string[]` | Field names this computed field depends on |
| `expr` | `Expression` | Expression evaluated to produce the field value |

---

### ComputedFieldsConfig

Configuration for all computed fields on a bucket.

```typescript
interface ComputedFieldsConfig {
  readonly bucket: string;
  readonly fields: Record<string, ComputedFieldDefinition>;
}
```

| Property | Type | Description |
|----------|------|-------------|
| `bucket` | `string` | Target bucket name |
| `fields` | `Record<string, ComputedFieldDefinition>` | Map of field name → definition |

---

### DerivedViewDefinition

Complete definition of a derived view.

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
| `name` | `string` | yes | Unique view name |
| `from` | `Record<string, string>` | yes | Alias → bucket mapping (e.g., `{ o: 'orders' }`) |
| `join` | `Record<string, string>` | no | Join conditions between aliases |
| `where` | `Record<string, unknown>` | no | Filter expression applied after joins |
| `groupBy` | `string \| readonly string[]` | no | Field(s) to group by |
| `select` | `Record<string, string \| Expression>` | yes | Output fields — field references or expressions |
| `reactive` | `boolean` | no | If `true`, the view auto-updates when source data changes |
| `orderBy` | `readonly OrderBySpec[]` | no | Sort specification |
| `limit` | `number` | no | Maximum number of result rows |

---

### OrderBySpec

Sort specification for a derived view.

```typescript
interface OrderBySpec {
  readonly field: string;
  readonly direction?: 'asc' | 'desc';
}
```

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `field` | `string` | — | Field to sort by |
| `direction` | `'asc' \| 'desc'` | `'asc'` | Sort direction |

---

### DerivedViewInfo

Summary information returned by `listViews()`.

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
| `from` | `Record<string, string>` | Source alias → bucket mapping |
| `reactive` | `boolean` | Whether the view auto-updates |
| `resultCount` | `number` | Current number of materialized rows |

---

### DerivedViewExplanation

Diagnostic information returned by `explainView()`.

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
| `sources` | `Record<string, string>` | Resolved source mappings |
| `joins` | `Record<string, string>` | Join conditions |
| `filters` | `Record<string, unknown>` | Active filter expressions |
| `groupBy` | `readonly string[]` | Grouping fields |
| `select` | `Record<string, string \| Expression>` | Output field expressions |
| `dependencies` | `readonly string[]` | Buckets this view depends on |

---

### ConstraintDefinition

Definition of an integrity constraint.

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

| Property | Type | Required | Default | Description |
|----------|------|----------|---------|-------------|
| `name` | `string` | yes | — | Unique constraint name |
| `on` | `string` | yes | — | Target bucket name |
| `expr` | `Expression` | yes | — | Expression that must evaluate to `true` for the record to be valid |
| `message` | `string` | yes | — | Error message when constraint is violated |
| `scope` | `'record' \| 'group'` | no | `'record'` | `'record'` validates individually; `'group'` validates across records |
| `groupBy` | `string` | no | — | Field to group by (only for `scope: 'group'`) |
| `operations` | `readonly ('insert' \| 'update' \| 'delete')[]` | no | all operations | Which operations trigger validation |

---

### ValidationResult

Result of expression validation.

```typescript
interface ValidationResult {
  valid: boolean;
  errors: string[];
  referencedFields: Set<string>;
}
```

| Property | Type | Description |
|----------|------|-------------|
| `valid` | `boolean` | Whether the expression is structurally valid |
| `errors` | `string[]` | List of validation error messages (empty if valid) |
| `referencedFields` | `Set<string>` | Set of field names referenced via `$field` in the expression |

---

## See Also

- [Expression Evaluator](./02-expression-evaluator.md) — `ExpressionEvaluator`, `evaluate()`, `registerOperator()`, and field references
- [Operators](./03-operators.md) — all 30+ built-in operators
- [Computed Manager](./05-computed-manager.md) — lower-level computed field management
- [View Manager](./07-view-manager.md) — lower-level derived view management
- [Constraint Manager](./11-constraint-manager.md) — lower-level constraint management
- [Errors](./14-errors.md) — `ExpressionError`, `ViewError`, `ConstraintViolationError`, and more
- **Source:** [`src/logic.ts`](../../src/logic.ts)
