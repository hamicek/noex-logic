# Expression Basics

Expressions are the foundation of everything in noex-logic. Every computed field, every view filter, every constraint — they all use the same expression language. In this chapter you'll learn how expressions work, from simple literals to nested operator trees.

## What You'll Learn

- The three expression types: literals, field references, and operators
- How `EvalContext` provides data to expressions
- How dot-path references access nested objects
- How operators nest to form complex calculations
- How to build a working order calculator with expressions

## Expression Types

Every expression is one of three things:

```text
Expression
    │
    ├── Literal        42, 'hello', true, null
    │
    ├── Field Ref      '$price', '$address.city'
    │
    └── Operator       { $add: ['$price', '$tax'] }
```

### Literals

A literal is a plain JavaScript value. It evaluates to itself:

```typescript
logic.evaluateExpression(42, { record: {} });       // 42
logic.evaluateExpression('hello', { record: {} });  // 'hello'
logic.evaluateExpression(true, { record: {} });     // true
logic.evaluateExpression(null, { record: {} });     // null
```

Literals are useful as constant values in expressions — for example, a tax rate of `0.21` or a threshold of `100`.

### Field References

A string starting with `$` reads a value from the current record:

```typescript
const ctx = { record: { price: 100, name: 'Widget' } };

logic.evaluateExpression('$price', ctx);  // 100
logic.evaluateExpression('$name', ctx);   // 'Widget'
```

If the field doesn't exist, the result is `undefined`:

```typescript
logic.evaluateExpression('$missing', { record: {} });  // undefined
```

**Dot-path references** access nested objects:

```typescript
const ctx = {
  record: {
    address: {
      city: 'Prague',
      zip: '11000',
    },
  },
};

logic.evaluateExpression('$address.city', ctx);  // 'Prague'
logic.evaluateExpression('$address.zip', ctx);   // '11000'
logic.evaluateExpression('$address.country', ctx); // undefined
```

**Important:** A string *without* the `$` prefix is a literal string, not a field reference:

```typescript
logic.evaluateExpression('price', ctx);   // 'price'  (the string itself)
logic.evaluateExpression('$price', ctx);  // 100       (the field value)
```

### Operators

An operator is a single-key object where the key starts with `$`:

```typescript
{ $add: [10, 5] }       // 15
{ $multiply: [3, 7] }   // 21
{ $upper: '$name' }     // 'WIDGET'
```

The operator name determines what computation to perform. The value is the argument — it can be a single expression or an array of expressions, depending on the operator.

## EvalContext

Every expression is evaluated against an `EvalContext`:

```typescript
interface EvalContext {
  record: Record<string, unknown>;
  vars?: Record<string, unknown>;
}
```

| Field | Purpose |
|-------|---------|
| `record` | The current record — field references (`$field`) read from here |
| `vars` | Optional extra variables — used by views for grouped/aggregate contexts |

The simplest context is just a record:

```typescript
const ctx = { record: { price: 100, qty: 5 } };
logic.evaluateExpression({ $multiply: ['$price', '$qty'] }, ctx);
// 500
```

Variables in `vars` are also accessible via `$`-prefixed references. When a key exists in both `vars` and `record`, `vars` takes precedence:

```typescript
const ctx = {
  record: { price: 100 },
  vars: { discount: 0.1 },
};

logic.evaluateExpression('$discount', ctx);  // 0.1 (from vars)
logic.evaluateExpression('$price', ctx);     // 100 (from record)
```

## Nesting Operators

Operators can nest to any depth. Each argument can itself be a literal, field reference, or another operator:

```typescript
// Simple: price + tax
{ $add: ['$price', '$tax'] }

// Nested: (price + tax) * quantity
{ $multiply: [{ $add: ['$price', '$tax'] }, '$quantity'] }

// Deeply nested: round((price * (1 + taxRate)) * qty, 2)
{
  $round: [
    {
      $multiply: [
        { $multiply: ['$price', { $add: [1, '$taxRate'] }] },
        '$qty',
      ],
    },
    2,
  ],
}
```

The evaluation proceeds inside-out — innermost expressions evaluate first:

```text
  Input: { $multiply: [{ $add: ['$price', '$tax'] }, '$qty'] }
  Context: { record: { price: 100, tax: 21, qty: 3 } }

  Step 1: evaluate '$price'  →  100
  Step 2: evaluate '$tax'    →  21
  Step 3: evaluate $add      →  100 + 21 = 121
  Step 4: evaluate '$qty'    →  3
  Step 5: evaluate $multiply →  121 * 3 = 363
```

## Common Operators

Here's a quick reference of the most-used operators. The full operator list is covered in the expression language chapter.

### Arithmetic

```typescript
{ $add: ['$a', '$b'] }        // a + b
{ $subtract: ['$a', '$b'] }   // a - b
{ $multiply: ['$a', '$b'] }   // a * b
{ $divide: ['$a', '$b'] }     // a / b
{ $round: ['$value', 2] }     // round to 2 decimals
```

### Comparison

```typescript
{ $eq: ['$status', 'active'] }      // status === 'active'
{ $gt: ['$price', 100] }            // price > 100
{ $between: ['$age', 18, 65] }      // 18 <= age <= 65
{ $in: ['$role', ['admin', 'mod']] } // role is one of
```

### Logical

```typescript
{ $and: [{ $gt: ['$age', 18] }, { $lt: ['$age', 65] }] }  // both true
{ $or: [{ $eq: ['$role', 'admin'] }, { $eq: ['$role', 'mod'] }] }
{ $not: { $eq: ['$status', 'deleted'] } }
{ $cond: [{ $gt: ['$score', 80] }, 'pass', 'fail'] }  // if/then/else
```

### String

```typescript
{ $concat: ['$first', ' ', '$last'] }  // join strings
{ $upper: '$name' }                     // UPPERCASE
{ $lower: '$name' }                     // lowercase
{ $trim: '$input' }                     // trim whitespace
```

## Complete Example: Order Calculator

A complete example that demonstrates all expression types — literals, field references, nesting, and multiple operator categories:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start();
  const logic = await Logic.start({ store });

  // Order record
  const order = {
    record: {
      product: 'Widget Pro',
      unitPrice: 249.90,
      quantity: 3,
      taxRate: 0.21,
      discount: 0.10,
    },
  };

  // 1. Subtotal: unitPrice * quantity
  const subtotal = logic.evaluateExpression(
    { $multiply: ['$unitPrice', '$quantity'] },
    order,
  );
  console.log('Subtotal:', subtotal); // 749.7

  // 2. Discount amount: subtotal * discount
  const discountAmt = logic.evaluateExpression(
    { $multiply: [
      { $multiply: ['$unitPrice', '$quantity'] },
      '$discount',
    ]},
    order,
  );
  console.log('Discount:', discountAmt); // 74.97

  // 3. Price after discount
  const afterDiscount = logic.evaluateExpression(
    { $subtract: [
      { $multiply: ['$unitPrice', '$quantity'] },
      { $multiply: [
        { $multiply: ['$unitPrice', '$quantity'] },
        '$discount',
      ]},
    ]},
    order,
  );
  console.log('After discount:', afterDiscount); // 674.73

  // 4. Total with tax, rounded to 2 decimals
  const total = logic.evaluateExpression(
    {
      $round: [
        {
          $multiply: [
            { $subtract: [
              { $multiply: ['$unitPrice', '$quantity'] },
              { $multiply: [
                { $multiply: ['$unitPrice', '$quantity'] },
                '$discount',
              ]},
            ]},
            { $add: [1, '$taxRate'] },
          ],
        },
        2,
      ],
    },
    order,
  );
  console.log('Total with tax:', total); // 816.42

  // 5. A formatted label
  const label = logic.evaluateExpression(
    { $concat: ['$product', ' x', '$quantity'] },
    order,
  );
  console.log('Label:', label); // 'Widget Pro x3'

  // 6. Conditional shipping
  const shipping = logic.evaluateExpression(
    { $cond: [
      { $gte: [{ $multiply: ['$unitPrice', '$quantity'] }, 500] },
      'Free',
      'Standard ($9.99)',
    ]},
    order,
  );
  console.log('Shipping:', shipping); // 'Free' (subtotal is 749.7 >= 500)

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Write expressions (as JSON objects) for the following calculations. Assume the record has fields `hours`, `rate`, `overtime`, and `name`.

1. **Gross pay**: `hours * rate`
2. **Overtime pay**: `overtime * rate * 1.5`
3. **Total pay**: gross + overtime pay
4. **Pay slip label**: `"Pay slip: <name>"` (use `$concat`)
5. **Bonus eligible**: `true` if total pay > 5000, else `false` (use `$cond` and `$gt`)

<details>
<summary>Solution</summary>

**1. Gross pay:**
```json
{ "$multiply": ["$hours", "$rate"] }
```

**2. Overtime pay:**
```json
{ "$multiply": [{ "$multiply": ["$overtime", "$rate"] }, 1.5] }
```

**3. Total pay:**
```json
{
  "$add": [
    { "$multiply": ["$hours", "$rate"] },
    { "$multiply": [{ "$multiply": ["$overtime", "$rate"] }, 1.5] }
  ]
}
```

**4. Pay slip label:**
```json
{ "$concat": ["Pay slip: ", "$name"] }
```

**5. Bonus eligible:**
```json
{
  "$cond": [
    {
      "$gt": [
        {
          "$add": [
            { "$multiply": ["$hours", "$rate"] },
            { "$multiply": [{ "$multiply": ["$overtime", "$rate"] }, 1.5] }
          ]
        },
        5000
      ]
    },
    true,
    false
  ]
}
```

</details>

## Summary

- Every expression is a **literal** (`42`), a **field reference** (`'$price'`), or an **operator** (`{ $add: [1, 2] }`)
- Field references start with `$` — `'$name'` reads `record.name`, `'$address.city'` reads nested paths
- Strings without `$` are literal strings, not references
- `EvalContext` has `record` (the current data) and optional `vars` (extra variables)
- Operators nest to any depth — evaluation proceeds inside-out
- Common categories: arithmetic (`$add`, `$multiply`), comparison (`$eq`, `$gt`), logical (`$and`, `$cond`), string (`$concat`, `$upper`)
- Expressions are JSON trees — structured, safe, and validatable (no `eval`, no parser)

## API Reference

- [Expression Evaluator](../../reference/expression-evaluator.md) — `evaluateExpression()`, `Expression`, `EvalContext`
- [Operators](../../reference/operators.md) — complete operator reference

---

Next: [First Computed Field](./03-first-computed-field.md)
