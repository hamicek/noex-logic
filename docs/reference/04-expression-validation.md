# Expression Validation

> Compile-time validation of expression trees — checks for unknown operators, argument shapes, nesting depth, and collects referenced fields without evaluating.

## Import

```typescript
import { validateExpression } from '@hamicek/noex-logic';
import type { ValidationResult } from '@hamicek/noex-logic';
```

## Function

### validateExpression()

```typescript
function validateExpression(
  expr: Expression,
  maxDepth?: number,
): ValidationResult
```

Validates an expression tree before evaluation. Walks the entire tree and checks for structural correctness without executing any operators.

**Parameters:**

| Name | Type | Required | Default | Description |
|------|------|----------|---------|-------------|
| expr | `Expression` | yes | — | Expression to validate |
| maxDepth | `number` | no | `50` | Maximum allowed nesting depth |

**Returns:** [`ValidationResult`](#validationresult) — validation outcome with errors and referenced fields

**Example:**

```typescript
// Valid expression
const result = validateExpression({
  $add: ['$price', '$tax'],
});
console.log(result.valid);            // true
console.log(result.errors);           // []
console.log(result.referencedFields); // Set { 'price', 'tax' }

// Invalid expression — unknown operator
const result2 = validateExpression({
  $unknown: [1, 2],
});
console.log(result2.valid);  // false
console.log(result2.errors); // ['Unknown operator: $unknown']
```

---

## What Gets Validated

### Unknown operators

Any `$`-prefixed key that doesn't match a known built-in operator is reported as an error.

```typescript
validateExpression({ $foo: 42 });
// errors: ['Unknown operator: $foo']
```

### Argument shape

Each operator has an expected argument shape. The validator checks the correct number and type of arguments.

| Shape | Description | Example operators |
|-------|-------------|-------------------|
| `single` | Single expression (not an array) | `$abs`, `$not`, `$upper`, `$lower`, `$length`, `$trim`, `$floor`, `$ceil`, `$year`, `$month`, `$day`, `$sum`, `$avg`, `$min`, `$max`, `$count` |
| `pair` | Array of exactly 2 elements | `$add`, `$subtract`, `$multiply`, `$divide`, `$mod`, `$eq`, `$neq`, `$gt`, `$gte`, `$lt`, `$lte`, `$daysBetween` |
| `triple` | Array of exactly 3 elements | `$between`, `$cond`, `$dateAdd` |
| `array` | Variable-length array | `$and`, `$or`, `$concat` |
| `expr_and_array` | `[expression, [...expressions]]` | `$in` |
| `any` | No restriction | `$round`, `$substring`, `$now` |

```typescript
// Wrong argument count
validateExpression({ $add: [1] });
// errors: ['$add: expected an array of 2 elements']

// Array where single expected
validateExpression({ $abs: [1, 2] });
// errors: ['$abs: expected a single expression, got an array']
```

### Nesting depth

Deeply nested expressions are rejected to prevent stack overflow. Default limit is 50 levels.

```typescript
validateExpression(deeplyNestedExpr, 10);
// errors: ['Maximum nesting depth (10) exceeded']
```

### Empty field references

A bare `$` with no field name is reported as an error.

```typescript
validateExpression('$');
// errors: ['Empty field reference "$"']
```

### Non-operator keys

Objects with keys that don't start with `$` are reported.

```typescript
validateExpression({ $add: [1, 2], extra: true } as any);
// errors: ['Unexpected non-operator keys in expression: extra']
```

### Multiple operator keys

An expression object must have exactly one `$`-prefixed key.

```typescript
validateExpression({ $add: [1, 2], $subtract: [3, 4] } as any);
// errors: ['Expression must have exactly one operator key, got: $add, $subtract']
```

### Empty objects

An object with no `$`-prefixed keys is reported.

```typescript
validateExpression({} as any);
// errors: ['Expression object has no operator ($-prefixed) key']
```

---

## Referenced Fields

The `referencedFields` set in the result collects all field names referenced via `$fieldName` strings in the expression tree. This is useful for dependency tracking without evaluation.

```typescript
const result = validateExpression({
  $cond: [
    { $gt: ['$age', 18] },
    { $concat: ['$firstName', ' ', '$lastName'] },
    'minor',
  ],
});

console.log(result.referencedFields);
// Set { 'age', 'firstName', 'lastName' }
```

Field references that use dot-path notation are tracked as the full path:

```typescript
const result = validateExpression({ $length: '$address.city' });
console.log(result.referencedFields);
// Set { 'address.city' }
```

---

## Types

### ValidationResult

The result of expression validation.

```typescript
interface ValidationResult {
  valid: boolean;
  errors: string[];
  referencedFields: Set<string>;
}
```

| Property | Type | Description |
|----------|------|-------------|
| `valid` | `boolean` | `true` if the expression has no errors |
| `errors` | `string[]` | List of validation error messages (empty if valid) |
| `referencedFields` | `Set<string>` | Field names referenced via `$fieldName` in the expression |

---

## See Also

- [Expression Evaluator](./02-expression-evaluator.md) — runtime evaluation of expression trees
- [Operators](./03-operators.md) — all 33 built-in operators and their argument shapes
- [Logic](./01-logic.md) — `logic.validateExpression()` convenience method
- **Source:** [`src/expr/validator.ts`](../../src/expr/validator.ts)
