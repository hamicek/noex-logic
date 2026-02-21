# Expression Evaluator

> Recursive JSON expression evaluator — evaluates expression trees against a context of record fields and variables, with extensible operator support.

## Import

```typescript
import {
  createEvaluator,
  ExpressionEvaluator,
  ExpressionError,
} from '@hamicek/noex-logic';

import type {
  Expression,
  ExpressionOperator,
  EvalContext,
  OperatorFn,
} from '@hamicek/noex-logic';
```

## Factory

### createEvaluator()

```typescript
function createEvaluator(): ExpressionEvaluator
```

Creates a fully configured `ExpressionEvaluator` with all built-in operators registered (arithmetic, comparison, logical, string, date, and aggregate).

**Returns:** `ExpressionEvaluator` — ready-to-use evaluator instance

**Example:**

```typescript
const evaluator = createEvaluator();

const result = evaluator.evaluate(
  { $add: ['$price', '$tax'] },
  { record: { price: 100, tax: 21 } },
);
// result === 121
```

---

## Instance Methods

### evaluator.evaluate()

```typescript
evaluate(expr: Expression, ctx: EvalContext): unknown
```

Evaluates an expression tree against the given context. Recursively resolves literals, field references, and operators.

**Expression resolution rules:**
1. `null`, `number`, `boolean` — returned as-is (literals)
2. `string` starting with `$` — resolved as a field reference (see [Field References](#field-references))
3. `string` without `$` prefix — returned as a string literal
4. `object` with a single `$`-prefixed key — evaluated as an operator call

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| expr | `Expression` | yes | Expression to evaluate |
| ctx | [`EvalContext`](#evalcontext) | yes | Context with `record` and optional `vars` |

**Returns:** `unknown` — the result of the expression

**Throws:** `ExpressionError` if evaluation fails (unknown operator, invalid operator structure)

**Example:**

```typescript
// Literal values
evaluator.evaluate(42, { record: {} });           // 42
evaluator.evaluate('hello', { record: {} });       // 'hello'
evaluator.evaluate(true, { record: {} });          // true
evaluator.evaluate(null, { record: {} });          // null

// Field reference
evaluator.evaluate('$name', { record: { name: 'Alice' } }); // 'Alice'

// Nested expression
evaluator.evaluate(
  { $gt: [{ $add: ['$price', '$tax'] }, 100] },
  { record: { price: 80, tax: 21 } },
);
// true (101 > 100)
```

---

### evaluator.registerOperator()

```typescript
registerOperator(name: string, fn: OperatorFn): void
```

Registers a custom operator function under the given name. The name should include the `$` prefix. If an operator with the same name already exists, it is overwritten.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Operator name including `$` prefix (e.g., `'$double'`) |
| fn | [`OperatorFn`](#operatorfn) | yes | Operator implementation function |

**Example:**

```typescript
evaluator.registerOperator('$double', (args, ctx, evaluate) => {
  const val = Number(evaluate(args as Expression, ctx));
  return val * 2;
});

evaluator.evaluate(
  { $double: '$price' },
  { record: { price: 50 } },
);
// 100
```

---

### evaluator.hasOperator()

```typescript
hasOperator(name: string): boolean
```

Checks whether an operator is registered.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Operator name including `$` prefix |

**Returns:** `boolean`

**Example:**

```typescript
evaluator.hasOperator('$add');    // true
evaluator.hasOperator('$foo');    // false
```

---

### evaluator.operatorNames

```typescript
get operatorNames(): ReadonlySet<string>
```

Returns all registered operator names as a read-only set.

**Returns:** `ReadonlySet<string>`

**Example:**

```typescript
const names = evaluator.operatorNames;
// Set { '$add', '$subtract', '$multiply', ... }
```

---

## Field References

Strings starting with `$` are treated as field references. The evaluator resolves them by looking up the field in the evaluation context.

**Resolution order:**
1. Check `ctx.vars` first — variables take precedence
2. Navigate `ctx.record` using dot-path segments

**Dot-path navigation:** `$address.city` is resolved as `ctx.record.address.city`. If any intermediate segment is `null` or `undefined`, the result is `undefined`.

**Examples:**

```typescript
const ctx = {
  record: {
    name: 'Alice',
    address: { city: 'Prague', zip: '110 00' },
  },
};

evaluator.evaluate('$name', ctx);           // 'Alice'
evaluator.evaluate('$address.city', ctx);   // 'Prague'
evaluator.evaluate('$address.country', ctx); // undefined
evaluator.evaluate('$missing', ctx);         // undefined
```

**Variable precedence:**

```typescript
evaluator.evaluate('$x', {
  record: { x: 'from-record' },
  vars: { x: 'from-vars' },
});
// 'from-vars' — vars take precedence
```

---

## Types

### Expression

A value that can be evaluated: a literal, a field reference, or an operator expression.

```typescript
type Expression =
  | number
  | string
  | boolean
  | null
  | ExpressionOperator;
```

| Variant | Description |
|---------|-------------|
| `number` | Numeric literal, returned as-is |
| `string` | String literal, or field reference if starting with `$` |
| `boolean` | Boolean literal, returned as-is |
| `null` | Null literal, returned as-is |
| `ExpressionOperator` | Operator object with one `$`-prefixed key |

---

### ExpressionOperator

An object with exactly one `$`-prefixed key whose value is the operator's arguments.

```typescript
type ExpressionOperator = {
  readonly [key: `$${string}`]: Expression | readonly Expression[];
};
```

**Examples:**

```typescript
{ $abs: '$value' }                     // single argument
{ $add: ['$price', '$tax'] }          // pair of arguments
{ $cond: ['$active', 'yes', 'no'] }   // triple
{ $and: ['$a', '$b', '$c', '$d'] }    // variable-length array
```

---

### EvalContext

Context object passed to `evaluate()` — provides the record and optional variables.

```typescript
interface EvalContext {
  readonly record: Record<string, unknown>;
  readonly vars?: Record<string, unknown>;
}
```

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `record` | `Record<string, unknown>` | yes | Current record — fields accessible via `$fieldName` |
| `vars` | `Record<string, unknown>` | no | Extra variables (for groupBy, aggregation, etc.) — take precedence over record fields |

---

### OperatorFn

The function signature for operator implementations.

```typescript
type OperatorFn = (
  args: unknown,
  ctx: EvalContext,
  evaluate: (expr: Expression, ctx: EvalContext) => unknown,
) => unknown;
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `args` | `unknown` | The raw argument value from the expression (before evaluation) |
| `ctx` | `EvalContext` | Current evaluation context |
| `evaluate` | `(expr: Expression, ctx: EvalContext) => unknown` | Recursive evaluator — call this to evaluate sub-expressions |

The `evaluate` callback enables recursive evaluation. Operators should call it on their arguments to support nested expressions.

---

## Errors

### ExpressionError

Thrown during expression evaluation when the evaluator encounters an invalid operator structure or an unregistered operator.

```typescript
class ExpressionError extends Error {
  name: 'ExpressionError';
}
```

**When thrown:**
- Operator object has zero or multiple `$`-prefixed keys
- Operator name is not registered

**Example:**

```typescript
try {
  evaluator.evaluate({ $unknown: 42 }, { record: {} });
} catch (err) {
  // ExpressionError: Unknown operator: $unknown
}
```

---

## See Also

- [Operators](./03-operators.md) — all 33 built-in operators
- [Expression Validation](./04-expression-validation.md) — `validateExpression()` for compile-time checks
- [Logic](./01-logic.md) — `logic.evaluateExpression()` convenience method
- **Source:** [`src/expr/evaluator.ts`](../../src/expr/evaluator.ts), [`src/index.ts`](../../src/index.ts)
