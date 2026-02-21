# Types

> Complete reference of all types and interfaces exported from `@hamicek/noex-logic` — organized by domain.

## Import

```typescript
import type {
  // Expression types
  Expression,
  ExpressionOperator,
  EvalContext,
  OperatorFn,
  ValidationResult,

  // Computed field types
  ComputedFieldDefinition,
  ComputedFieldsConfig,

  // View types
  DerivedViewDefinition,
  DerivedViewExplanation,
  DerivedViewInfo,
  OrderBySpec,
  CompiledViewFn,
  ViewStrategy,

  // Constraint types
  ConstraintDefinition,

  // Config types
  LogicConfig,
} from '@hamicek/noex-logic';
```

---

## Expression Types

### Expression

```typescript
type Expression = number | string | boolean | null | ExpressionOperator;
```

A JSON expression tree node. Can be:

| Variant | Example | Meaning |
|---------|---------|---------|
| `number` | `42` | Numeric literal |
| `string` | `'hello'` | String literal (or field reference if `$`-prefixed) |
| `boolean` | `true` | Boolean literal |
| `null` | `null` | Null literal |
| `ExpressionOperator` | `{ $add: [1, 2] }` | Operator call |

**Field references:** Strings starting with `$` are resolved against the evaluation context. Dot-path notation is supported: `'$address.city'` resolves to `record.address.city`.

**Source:** [`src/expr/types.ts`](../../src/expr/types.ts)

---

### ExpressionOperator

```typescript
type ExpressionOperator = {
  readonly [key: `$${string}`]: Expression | readonly Expression[];
};
```

An object with exactly one `$`-prefixed key representing an operator call. The key is the operator name, the value is its argument(s).

**Examples:**

```typescript
// Single argument
{ $abs: '$price' }

// Pair argument
{ $add: ['$quantity', 1] }

// Array argument
{ $and: [{ $gt: ['$age', 18] }, { $eq: ['$active', true] }] }
```

**Source:** [`src/expr/types.ts`](../../src/expr/types.ts)

---

### EvalContext

```typescript
interface EvalContext {
  readonly record: Record<string, unknown>;
  readonly vars?: Record<string, unknown>;
}
```

Context passed to expression evaluation. Field references (`$fieldName`) are resolved against `record`. Optional `vars` take precedence over record fields for non-dotted lookups.

| Property | Type | Description |
|----------|------|-------------|
| `record` | `Record<string, unknown>` | Current record — fields accessible via `$fieldName` |
| `vars` | `Record<string, unknown>?` | Extra variables (for groupBy context, aggregation, etc.) — take precedence over record fields |

**Example:**

```typescript
const ctx: EvalContext = {
  record: { price: 100, quantity: 3 },
  vars: { taxRate: 0.21 },
};
// $price → 100, $quantity → 3, $taxRate → 0.21
```

**Source:** [`src/expr/types.ts`](../../src/expr/types.ts)

---

### OperatorFn

```typescript
type OperatorFn = (
  args: unknown,
  ctx: EvalContext,
  evaluate: (expr: Expression, ctx: EvalContext) => unknown,
) => unknown;
```

Signature for custom operator implementations registered via `evaluator.registerOperator()`.

| Parameter | Type | Description |
|-----------|------|-------------|
| `args` | `unknown` | The operator's argument(s) — shape depends on the operator |
| `ctx` | `EvalContext` | Current evaluation context |
| `evaluate` | `(expr, ctx) => unknown` | Recursive evaluator — call this to evaluate sub-expressions |

**Example:**

```typescript
// Custom $double operator
evaluator.registerOperator('$double', (args, ctx, evaluate) => {
  const value = evaluate(args as Expression, ctx);
  return (value as number) * 2;
});
```

**Source:** [`src/expr/types.ts`](../../src/expr/types.ts)

---

### ValidationResult

```typescript
interface ValidationResult {
  valid: boolean;
  errors: string[];
  referencedFields: Set<string>;
}
```

Result of `validateExpression()` — reports whether an expression tree is structurally valid.

| Property | Type | Description |
|----------|------|-------------|
| `valid` | `boolean` | `true` if no errors were found |
| `errors` | `string[]` | List of validation error messages (empty if valid) |
| `referencedFields` | `Set<string>` | All field names referenced via `$field` in the expression |

**Example:**

```typescript
import { validateExpression } from '@hamicek/noex-logic';

const result = validateExpression({ $add: ['$price', '$tax'] });
// { valid: true, errors: [], referencedFields: Set {'price', 'tax'} }

const bad = validateExpression({ $unknown: 1 });
// { valid: false, errors: ['Unknown operator: $unknown'], referencedFields: Set {} }
```

**Source:** [`src/expr/validator.ts`](../../src/expr/validator.ts)

---

## Computed Field Types

### ComputedFieldDefinition

```typescript
interface ComputedFieldDefinition {
  readonly depends: readonly string[];
  readonly expr: Expression;
}
```

Definition of a single computed field — an expression that is automatically evaluated when its dependencies change.

| Property | Type | Description |
|----------|------|-------------|
| `depends` | `readonly string[]` | Field names this computation depends on — changes to these trigger recomputation |
| `expr` | `Expression` | JSON expression tree to evaluate |

**Example:**

```typescript
const total: ComputedFieldDefinition = {
  depends: ['quantity', 'unitPrice'],
  expr: { $multiply: ['$quantity', '$unitPrice'] },
};
```

**Source:** [`src/computed/types.ts`](../../src/computed/types.ts)

---

### ComputedFieldsConfig

```typescript
interface ComputedFieldsConfig {
  readonly bucket: string;
  readonly fields: Record<string, ComputedFieldDefinition>;
}
```

Configuration for all computed fields on a single bucket.

| Property | Type | Description |
|----------|------|-------------|
| `bucket` | `string` | Bucket name |
| `fields` | `Record<string, ComputedFieldDefinition>` | Map of output field name → definition |

**Example:**

```typescript
const config: ComputedFieldsConfig = {
  bucket: 'orders',
  fields: {
    total: {
      depends: ['quantity', 'unitPrice'],
      expr: { $multiply: ['$quantity', '$unitPrice'] },
    },
    discountedTotal: {
      depends: ['total', 'discount'],
      expr: { $subtract: ['$total', '$discount'] },
    },
  },
};
```

**Source:** [`src/computed/types.ts`](../../src/computed/types.ts)

---

## View Types

### DerivedViewDefinition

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

Complete definition of a derived view — a cross-bucket query with joins, filters, grouping, and expressions.

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `name` | `string` | yes | Unique view name |
| `from` | `Record<string, string>` | yes | Alias → bucket name mappings. Use `'@viewName'` prefix for view-to-view references |
| `join` | `Record<string, string>` | no | Join conditions: `{ 'alias.field': 'alias.field' }` |
| `where` | `Record<string, unknown>` | no | Filter conditions with alias-prefixed field names |
| `groupBy` | `string \| readonly string[]` | no | Fields to group by (uses `'alias.field'` format) |
| `select` | `Record<string, string \| Expression>` | yes | Output fields: field name → `'alias.field'` string or `Expression` |
| `reactive` | `boolean` | no | If `true`, automatically re-compute when source data changes |
| `orderBy` | `readonly OrderBySpec[]` | no | Sort order for results |
| `limit` | `number` | no | Maximum number of result records |

**Example:**

```typescript
const view: DerivedViewDefinition = {
  name: 'order-summary',
  from: { o: 'orders', c: 'customers' },
  join: { 'o.customerId': 'c.id' },
  where: { 'o.status': 'completed' },
  groupBy: 'c.id',
  select: {
    customerId: '$c.id',
    customerName: '$c.name',
    totalSpent: { $sum: '$o.total' },
    orderCount: { $count: '$o.id' },
  },
  reactive: true,
  orderBy: [{ field: 'totalSpent', direction: 'desc' }],
  limit: 100,
};
```

**Source:** [`src/views/types.ts`](../../src/views/types.ts)

---

### OrderBySpec

```typescript
interface OrderBySpec {
  readonly field: string;
  readonly direction?: 'asc' | 'desc';
}
```

Sort specification for view results.

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `field` | `string` | yes | Field name to sort by |
| `direction` | `'asc' \| 'desc'` | no | Sort direction (default: `'asc'`) |

**Source:** [`src/views/types.ts`](../../src/views/types.ts)

---

### DerivedViewInfo

```typescript
interface DerivedViewInfo {
  readonly name: string;
  readonly from: Record<string, string>;
  readonly reactive: boolean;
  readonly resultCount: number;
}
```

Summary information about a registered view, returned by `logic.listViews()`.

| Property | Type | Description |
|----------|------|-------------|
| `name` | `string` | View name |
| `from` | `Record<string, string>` | Source alias → bucket mappings |
| `reactive` | `boolean` | Whether the view auto-updates on source changes |
| `resultCount` | `number` | Current number of result records |

**Source:** [`src/views/types.ts`](../../src/views/types.ts)

---

### DerivedViewExplanation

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

Detailed explanation of a view's structure, returned by `logic.explainView()`.

| Property | Type | Description |
|----------|------|-------------|
| `name` | `string` | View name |
| `sources` | `Record<string, string>` | Alias → bucket mappings |
| `joins` | `Record<string, string>` | Join conditions |
| `filters` | `Record<string, unknown>` | Active filter conditions |
| `groupBy` | `readonly string[]` | Grouping fields |
| `select` | `Record<string, string \| Expression>` | Output field definitions |
| `dependencies` | `readonly string[]` | Names of views this view depends on (via `@viewName` references) |

**Source:** [`src/views/types.ts`](../../src/views/types.ts)

---

### CompiledViewFn

```typescript
type CompiledViewFn = (
  sources: Readonly<Record<string, readonly Record<string, unknown>[]>>,
  evaluator: ExpressionEvaluator,
) => Record<string, unknown>[];
```

A compiled view function — takes source data and an evaluator, returns result records. Created by `compileView()`.

| Parameter | Type | Description |
|-----------|------|-------------|
| `sources` | `Record<string, readonly Record<string, unknown>[]>` | Map of alias → array of source records |
| `evaluator` | `ExpressionEvaluator` | Expression evaluator for computing select expressions |

**Returns:** `Record<string, unknown>[]` — array of result records

**Source:** [`src/views/view-compiler.ts`](../../src/views/view-compiler.ts)

---

### ViewStrategy

```typescript
type ViewStrategy =
  | 'full'
  | 'incremental-simple'
  | 'incremental-join'
  | 'incremental-aggregate';
```

Materialization strategy selected by `selectStrategy()` based on the view definition.

| Value | When Selected |
|-------|---------------|
| `'full'` | View references other views (`@viewName`), or complex cases |
| `'incremental-simple'` | Single source, no groupBy, no joins |
| `'incremental-join'` | Multiple sources with joins, no groupBy |
| `'incremental-aggregate'` | Has `groupBy` clause |

**Source:** [`src/views/incremental-strategy.ts`](../../src/views/incremental-strategy.ts)

---

## Constraint Types

### ConstraintDefinition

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

Definition of an integrity constraint on a bucket.

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `name` | `string` | yes | Unique constraint name |
| `on` | `string` | yes | Bucket the constraint applies to |
| `expr` | `Expression` | yes | Expression that must evaluate to `true` for the record to be valid |
| `message` | `string` | yes | Error message returned on violation |
| `scope` | `'record' \| 'group'` | no | Validation scope (default: `'record'`) |
| `groupBy` | `string` | no | Field to group by (required when `scope` is `'group'`) |
| `operations` | `readonly ('insert' \| 'update' \| 'delete')[]` | no | Operations the constraint applies to (default: `['insert', 'update']`) |

**Example:**

```typescript
const constraint: ConstraintDefinition = {
  name: 'positive-price',
  on: 'products',
  expr: { $gt: ['$price', 0] },
  message: 'Price must be positive',
  operations: ['insert', 'update'],
};
```

**Source:** [`src/constraints/types.ts`](../../src/constraints/types.ts)

---

## Config Types

### LogicConfig

```typescript
interface LogicConfig {
  readonly store: Store;
  readonly persistence?: StorageAdapter;
}
```

Configuration for `Logic.start()`.

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `store` | `Store` | yes | noex-store instance — all computed fields, views, and constraints operate against this store |
| `persistence` | `StorageAdapter` | no | Storage adapter for persisting logic definitions across restarts |

**Example:**

```typescript
import { Logic } from '@hamicek/noex-logic';
import { Store } from '@hamicek/noex-store';
import { MemoryStorageAdapter } from '@hamicek/noex';

const store = new Store();
const logic = await Logic.start({
  store,
  persistence: new MemoryStorageAdapter(),
});
```

**Source:** [`src/types.ts`](../../src/types.ts)

---

## See Also

- [Logic](./01-logic.md) — main entry point using these types
- [Expression Evaluator](./02-expression-evaluator.md) — `Expression`, `EvalContext`, `OperatorFn` usage
- [Operators](./03-operators.md) — built-in operator reference
- [Expression Validation](./04-expression-validation.md) — `ValidationResult` usage
- [Computed Manager](./05-computed-manager.md) — `ComputedFieldsConfig` usage
- [View Manager](./07-view-manager.md) — `DerivedViewDefinition` usage
- [Constraint Manager](./11-constraint-manager.md) — `ConstraintDefinition` usage
- [Errors](./14-errors.md) — error classes reference
