# Validation

Before evaluating an expression — especially one provided by a user through a UI or API — you should validate it. The `validateExpression()` method checks that the expression tree is well-formed, operators are known, arguments have the right shape, and nesting depth is within limits. This chapter covers how to use it.

## What You'll Learn

- How `validateExpression()` works and what it checks
- The `ValidationResult` interface: `valid`, `errors`, and `referencedFields`
- Common validation errors and how to fix them
- How to use `referencedFields` to verify dependencies
- A pattern for safely handling user-supplied expressions

## Why Validate?

Expressions are JSON objects. They can come from:

- **Your code** — relatively safe, but typos happen
- **A configuration file** — might have mistakes
- **User input** — might be anything

Without validation, a malformed expression causes a runtime error during evaluation. Validation catches these issues upfront:

```text
  User input  →  validateExpression()  →  valid? → evaluate
                                            │
                                           invalid → show errors to user
```

## Using validateExpression()

Call `logic.validateExpression()` with an expression:

```typescript
const result = logic.validateExpression({
  $add: ['$price', '$tax'],
});

console.log(result.valid);            // true
console.log(result.errors);           // []
console.log(result.referencedFields); // Set { 'price', 'tax' }
```

## ValidationResult

The return value has three fields:

```typescript
interface ValidationResult {
  valid: boolean;
  errors: string[];
  referencedFields: Set<string>;
}
```

| Field | Type | Description |
|-------|------|-------------|
| `valid` | `boolean` | `true` if the expression has no errors |
| `errors` | `string[]` | List of error messages (empty when valid) |
| `referencedFields` | `Set<string>` | All field names referenced via `$` (without the `$` prefix) |

## What Gets Checked

### 1. Known Operators

Unknown operators are flagged:

```typescript
const r = logic.validateExpression({ $foobar: 42 });
// r.valid → false
// r.errors → ['Unknown operator: $foobar']
```

### 2. Argument Shape

Each operator expects a specific argument shape:

```typescript
// $add expects [a, b], not a single value
const r = logic.validateExpression({ $add: 'not-an-array' });
// r.errors → ['$add: expected an array of 2 elements']

// $abs expects a single value, not an array
const r2 = logic.validateExpression({ $abs: [1, 2, 3] });
// r2.errors → ['$abs: expected a single expression, got an array']

// $between expects [value, min, max] — 3 elements
const r3 = logic.validateExpression({ $between: [1, 2] });
// r3.errors → ['$between: expected an array of 3 elements']
```

### 3. Single Operator Key

An expression object must have exactly one `$`-prefixed key:

```typescript
// Two operators in one object
const r = logic.validateExpression({ $add: [1, 2], $multiply: [3, 4] });
// r.errors → ['Expression must have exactly one operator key, got: $add, $multiply']
```

### 4. No Non-Operator Keys

Object keys without `$` are not allowed:

```typescript
const r = logic.validateExpression({ $add: [1, 2], label: 'sum' });
// r.errors → ['Unexpected non-operator keys in expression: label']
```

### 5. Empty Field References

The bare `'$'` (dollar sign with nothing after it) is invalid:

```typescript
const r = logic.validateExpression('$');
// r.errors → ['Empty field reference "$"']
```

### 6. Nesting Depth

Expressions nested more than 50 levels deep are rejected (configurable):

```typescript
// Build a deeply nested expression
let expr: any = 1;
for (let i = 0; i < 55; i++) {
  expr = { $abs: expr };
}

const r = logic.validateExpression(expr);
// r.errors → ['Maximum nesting depth (50) exceeded']
```

## The referencedFields Set

`referencedFields` collects all field names that the expression reads from. This is useful for:

- **Dependency tracking**: ensure a computed field's `depends` array matches the expression
- **UI display**: show which fields the expression uses
- **Security**: verify users only reference allowed fields

```typescript
const r = logic.validateExpression({
  $round: [
    {
      $multiply: [
        { $multiply: ['$unitPrice', '$quantity'] },
        { $subtract: [1, '$discount'] },
      ],
    },
    2,
  ],
});

console.log(r.referencedFields);
// Set { 'unitPrice', 'quantity', 'discount' }
```

Dot-path references include the full path:

```typescript
const r = logic.validateExpression({
  $concat: ['$user.name', ' (', '$user.role', ')'],
});

console.log(r.referencedFields);
// Set { 'user.name', 'user.role' }
```

## Common Validation Patterns

### Pattern 1: Validate Before Saving

When a user defines a computed field expression through a UI, validate before persisting:

```typescript
function saveComputedField(
  logic: Logic,
  bucket: string,
  fieldName: string,
  depends: string[],
  expr: Expression,
): { ok: boolean; errors?: string[] } {
  // Step 1: Validate the expression
  const result = logic.validateExpression(expr);

  if (!result.valid) {
    return { ok: false, errors: result.errors };
  }

  // Step 2: Check that all referenced fields are in depends
  for (const field of result.referencedFields) {
    if (!depends.includes(field)) {
      return {
        ok: false,
        errors: [`Expression references '$${field}' which is not in depends`],
      };
    }
  }

  return { ok: true };
}
```

### Pattern 2: Restrict Allowed Fields

Only allow the user to reference specific fields:

```typescript
function validateUserExpression(
  logic: Logic,
  expr: Expression,
  allowedFields: string[],
): { valid: boolean; errors: string[] } {
  const result = logic.validateExpression(expr);
  const errors = [...result.errors];

  for (const field of result.referencedFields) {
    if (!allowedFields.includes(field)) {
      errors.push(`Field '${field}' is not available. Allowed: ${allowedFields.join(', ')}`);
    }
  }

  return { valid: errors.length === 0, errors };
}

// Usage
const check = validateUserExpression(
  logic,
  { $add: ['$price', '$secretField'] },
  ['price', 'quantity', 'name'],
);
// check.valid → false
// check.errors → ["Field 'secretField' is not available. Allowed: price, quantity, name"]
```

## Complete Example: Expression Builder with Validation

A complete example showing how to validate expressions from user input:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, type Expression } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start();
  const logic = await Logic.start({ store });

  // Simulate user-provided expressions
  const userExpressions: { name: string; expr: Expression }[] = [
    {
      name: 'Total price',
      expr: { $multiply: ['$price', '$quantity'] },
    },
    {
      name: 'Bad operator',
      expr: { $explode: ['$a', '$b'] } as any,
    },
    {
      name: 'Wrong argument shape',
      expr: { $add: 'oops' } as any,
    },
    {
      name: 'Discount label',
      expr: {
        $concat: [
          '$productName',
          ': ',
          { $round: [{ $multiply: ['$price', { $subtract: [1, '$discount'] }] }, 2] },
        ],
      },
    },
    {
      name: 'Empty reference',
      expr: { $add: ['$', 5] } as any,
    },
  ];

  for (const { name, expr } of userExpressions) {
    const result = logic.validateExpression(expr);

    if (result.valid) {
      console.log(`✓ "${name}" is valid`);
      console.log(`  Fields: ${[...result.referencedFields].join(', ')}`);
    } else {
      console.log(`✗ "${name}" has errors:`);
      for (const err of result.errors) {
        console.log(`  - ${err}`);
      }
    }
    console.log();
  }

  await logic.destroy();
  await store.stop();
}

main();

// Output:
// ✓ "Total price" is valid
//   Fields: price, quantity
//
// ✗ "Bad operator" has errors:
//   - Unknown operator: $explode
//
// ✗ "Wrong argument shape" has errors:
//   - $add: expected an array of 2 elements
//
// ✓ "Discount label" is valid
//   Fields: productName, price, discount
//
// ✗ "Empty reference" has errors:
//   - Empty field reference "$"
```

## Exercise

Write a validation function `checkComputedExpr(logic, expr, depends)` that:

1. Validates the expression with `validateExpression()`
2. Checks that every `referencedField` is in the `depends` array
3. Returns `{ valid: boolean, errors: string[] }`

Test it with:
- `expr: { $add: ['$a', '$b'] }`, `depends: ['a', 'b']` → valid
- `expr: { $add: ['$a', '$c'] }`, `depends: ['a', 'b']` → error about `$c`
- `expr: { $explode: 42 }`, `depends: []` → error about unknown operator

<details>
<summary>Solution</summary>

```typescript
function checkComputedExpr(
  logic: Logic,
  expr: Expression,
  depends: string[],
): { valid: boolean; errors: string[] } {
  const result = logic.validateExpression(expr);
  const errors = [...result.errors];

  // Check that all referenced fields are declared in depends
  for (const field of result.referencedFields) {
    if (!depends.includes(field)) {
      errors.push(
        `Expression references '$${field}' but it's not in depends: [${depends.join(', ')}]`,
      );
    }
  }

  return { valid: errors.length === 0, errors };
}

// Test 1: valid
const r1 = checkComputedExpr(logic, { $add: ['$a', '$b'] }, ['a', 'b']);
// r1 → { valid: true, errors: [] }

// Test 2: missing dependency
const r2 = checkComputedExpr(logic, { $add: ['$a', '$c'] }, ['a', 'b']);
// r2 → { valid: false, errors: ["Expression references '$c' but it's not in depends: [a, b]"] }

// Test 3: unknown operator
const r3 = checkComputedExpr(logic, { $explode: 42 } as any, []);
// r3 → { valid: false, errors: ['Unknown operator: $explode'] }
```

</details>

## Summary

- `validateExpression()` checks expression structure **before** evaluation — catches typos and malformed input early
- `ValidationResult` provides `valid` (boolean), `errors` (string[]), and `referencedFields` (Set)
- The validator checks: known operators, argument shapes, single operator key, no non-operator keys, non-empty field references, and nesting depth (max 50)
- `referencedFields` lists all fields the expression reads — useful for dependency checking and access control
- Always validate user-supplied expressions before saving or evaluating them
- Combine validation with `referencedFields` to enforce allowed fields and correct `depends` arrays

## API Reference

- [Validator](../../reference/validator.md) — `validateExpression()`, `ValidationResult`

---

Next: [Defining Computed Fields](../04-computed-fields/01-defining-computed-fields.md)
