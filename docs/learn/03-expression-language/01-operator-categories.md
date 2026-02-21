# Operator Categories

In the previous chapter you learned the basics: `$add`, `$multiply`, `$eq`, `$concat`. But noex-logic ships with **38 built-in operators** across 6 categories. This chapter is your complete operator reference for the learning path — organized by category with examples and edge cases.

## What You'll Learn

- All 6 operator categories and their operators
- The argument shape each operator expects (single, pair, triple, array)
- How null and undefined values are handled in each category
- Division by zero, empty collections, and other edge cases
- How to choose the right operator for your use case

## Overview

```text
┌──────────────────────────────────────────────────────────┐
│                   38 BUILT-IN OPERATORS                   │
│                                                           │
│  Arithmetic (9)  │  Comparison (8)  │  Logical (4)       │
│  $add $subtract  │  $eq   $neq      │  $and  $or         │
│  $multiply       │  $gt   $gte      │  $not  $cond       │
│  $divide $mod    │  $lt   $lte      │                    │
│  $abs $round     │  $between $in    │                    │
│  $floor $ceil    │                  │                    │
│                  │                  │                    │
│  String (6)      │  Date (6)        │  Aggregate (5)     │
│  $concat $upper  │  $now  $year     │  $sum  $avg        │
│  $lower $length  │  $month $day     │  $min  $max        │
│  $trim           │  $daysBetween    │  $count            │
│  $substring      │  $dateAdd        │                    │
└──────────────────────────────────────────────────────────┘
```

## Arithmetic (9 operators)

Arithmetic operators work with numbers. Null and undefined values are treated as `0`.

| Operator | Shape | Description |
|----------|-------|-------------|
| `$add` | `[a, b]` | Addition |
| `$subtract` | `[a, b]` | Subtraction |
| `$multiply` | `[a, b]` | Multiplication |
| `$divide` | `[a, b]` | Division |
| `$mod` | `[a, b]` | Modulo (remainder) |
| `$abs` | `value` | Absolute value |
| `$round` | `value` or `[value, decimals]` | Round to integer or N decimals |
| `$floor` | `value` | Round down |
| `$ceil` | `value` | Round up |

### Examples

```typescript
const ctx = { record: { price: 249.90, qty: 3, tax: 21 } };

// Basic arithmetic
logic.evaluateExpression({ $add: ['$price', '$tax'] }, ctx);       // 270.9
logic.evaluateExpression({ $subtract: ['$price', 50] }, ctx);      // 199.9
logic.evaluateExpression({ $multiply: ['$price', '$qty'] }, ctx);  // 749.7
logic.evaluateExpression({ $divide: ['$price', '$qty'] }, ctx);    // 83.3
logic.evaluateExpression({ $mod: [10, 3] }, ctx);                  // 1

// Rounding
logic.evaluateExpression({ $round: ['$price'] }, ctx);             // 250
logic.evaluateExpression({ $round: [249.956, 2] }, ctx);           // 249.96
logic.evaluateExpression({ $floor: '$price' }, ctx);              // 249
logic.evaluateExpression({ $ceil: '$price' }, ctx);               // 250

// Absolute value
logic.evaluateExpression({ $abs: -42 }, ctx);                      // 42
logic.evaluateExpression({ $abs: { $subtract: [10, 30] } }, ctx);  // 20
```

### Null Handling

```typescript
// Null is treated as 0 in arithmetic
logic.evaluateExpression({ $add: [null, 5] }, ctx);       // 5
logic.evaluateExpression({ $multiply: [null, 100] }, ctx); // 0

// Undefined fields also treated as 0
logic.evaluateExpression({ $add: ['$missing', 5] }, ctx);  // 5
```

### Division by Zero

```typescript
logic.evaluateExpression({ $divide: [5, 0] }, ctx);   // Infinity
logic.evaluateExpression({ $divide: [-5, 0] }, ctx);  // -Infinity
logic.evaluateExpression({ $divide: [0, 0] }, ctx);   // 0
logic.evaluateExpression({ $mod: [5, 0] }, ctx);       // 0
```

## Comparison (8 operators)

Comparison operators return `true` or `false`.

| Operator | Shape | Description |
|----------|-------|-------------|
| `$eq` | `[a, b]` | Strict equality (`===`) |
| `$neq` | `[a, b]` | Strict inequality (`!==`) |
| `$gt` | `[a, b]` | Greater than |
| `$gte` | `[a, b]` | Greater than or equal |
| `$lt` | `[a, b]` | Less than |
| `$lte` | `[a, b]` | Less than or equal |
| `$between` | `[value, min, max]` | `min <= value <= max` |
| `$in` | `[value, [...options]]` | Value is in the list |

### Examples

```typescript
const ctx = { record: { status: 'active', age: 25, role: 'admin' } };

// Equality (strict — no type coercion)
logic.evaluateExpression({ $eq: ['$status', 'active'] }, ctx);  // true
logic.evaluateExpression({ $eq: [0, null] }, ctx);               // false
logic.evaluateExpression({ $neq: ['$status', 'deleted'] }, ctx); // true

// Ordering (numeric comparison)
logic.evaluateExpression({ $gt: ['$age', 18] }, ctx);   // true
logic.evaluateExpression({ $gte: ['$age', 25] }, ctx);  // true
logic.evaluateExpression({ $lt: ['$age', 30] }, ctx);   // true
logic.evaluateExpression({ $lte: ['$age', 24] }, ctx);  // false

// Range
logic.evaluateExpression({ $between: ['$age', 18, 65] }, ctx);  // true

// Membership
logic.evaluateExpression(
  { $in: ['$role', ['admin', 'moderator']] },
  ctx,
);  // true
```

### $eq Uses Strict Equality

`$eq` compares with `===` — no type coercion:

```typescript
logic.evaluateExpression({ $eq: [0, '0'] }, ctx);       // false (different types)
logic.evaluateExpression({ $eq: [null, null] }, ctx);    // true
logic.evaluateExpression({ $eq: [null, undefined] }, ctx); // false
```

### $gt, $gte, $lt, $lte Convert to Number

Ordering operators convert both sides to numbers before comparing:

```typescript
logic.evaluateExpression({ $gt: ['5', 3] }, ctx);  // true (Number('5') > 3)
```

## Logical (4 operators)

Logical operators combine boolean conditions with short-circuit evaluation.

| Operator | Shape | Description |
|----------|-------|-------------|
| `$and` | `[...conditions]` | All conditions truthy (short-circuit) |
| `$or` | `[...conditions]` | Any condition truthy (short-circuit) |
| `$not` | `condition` | Logical negation |
| `$cond` | `[condition, then, else]` | If / then / else |

### Examples

```typescript
const ctx = {
  record: { age: 25, role: 'admin', active: true, score: 85 },
};

// $and — all must be truthy
logic.evaluateExpression(
  { $and: [
    { $gt: ['$age', 18] },
    { $eq: ['$active', true] },
  ]},
  ctx,
);  // true

// $or — at least one must be truthy
logic.evaluateExpression(
  { $or: [
    { $eq: ['$role', 'admin'] },
    { $eq: ['$role', 'moderator'] },
  ]},
  ctx,
);  // true

// $not — logical negation
logic.evaluateExpression(
  { $not: { $eq: ['$active', false] } },
  ctx,
);  // true

// $cond — if / then / else
logic.evaluateExpression(
  { $cond: [
    { $gte: ['$score', 80] },
    'pass',
    'fail',
  ]},
  ctx,
);  // 'pass'
```

### Short-Circuit Evaluation

`$and` stops at the first falsy value. `$or` stops at the first truthy value. `$cond` only evaluates the chosen branch:

```typescript
// Second condition is never evaluated
logic.evaluateExpression(
  { $and: [false, { $divide: [1, 0] }] },
  ctx,
);  // false — no Infinity

// Only the "then" branch runs
logic.evaluateExpression(
  { $cond: [true, 42, { $divide: [1, 0] }] },
  ctx,
);  // 42 — the else branch is skipped
```

### Empty Collections

```typescript
logic.evaluateExpression({ $and: [] }, ctx);  // true  (vacuously true)
logic.evaluateExpression({ $or: [] }, ctx);   // false (vacuously false)
```

## String (6 operators)

String operators work with text. Null values are converted to empty strings.

| Operator | Shape | Description |
|----------|-------|-------------|
| `$concat` | `[...parts]` | Join all parts as strings |
| `$upper` | `value` | Convert to UPPERCASE |
| `$lower` | `value` | Convert to lowercase |
| `$length` | `value` | String length |
| `$trim` | `value` | Remove leading/trailing whitespace |
| `$substring` | `[value, start]` or `[value, start, length]` | Extract a substring |

### Examples

```typescript
const ctx = {
  record: { first: 'Alice', last: 'Smith', email: '  alice@example.com  ' },
};

// Concatenation
logic.evaluateExpression(
  { $concat: ['$first', ' ', '$last'] },
  ctx,
);  // 'Alice Smith'

// Case conversion
logic.evaluateExpression({ $upper: '$first' }, ctx);  // 'ALICE'
logic.evaluateExpression({ $lower: '$last' }, ctx);   // 'smith'

// Length
logic.evaluateExpression({ $length: '$first' }, ctx);  // 5

// Trim whitespace
logic.evaluateExpression({ $trim: '$email' }, ctx);  // 'alice@example.com'

// Substring
logic.evaluateExpression({ $substring: ['$first', 0, 3] }, ctx);  // 'Ali'
logic.evaluateExpression({ $substring: ['$first', 2] }, ctx);     // 'ice'
```

### Null Handling

```typescript
// Null is converted to empty string
logic.evaluateExpression({ $concat: ['hello', null, 'world'] }, ctx);  // 'helloworld'
logic.evaluateExpression({ $upper: null }, ctx);   // ''
logic.evaluateExpression({ $length: null }, ctx);  // 0
```

## Date (6 operators)

Date operators work with ISO date strings and `Date` objects.

| Operator | Shape | Description |
|----------|-------|-------------|
| `$now` | `true` | Current date/time as ISO string |
| `$year` | `dateValue` | Year number (e.g. 2024) |
| `$month` | `dateValue` | Month 1–12 |
| `$day` | `dateValue` | Day of month 1–31 |
| `$daysBetween` | `[dateA, dateB]` | Days between A and B (B − A) |
| `$dateAdd` | `[date, amount, unit]` | Add time to a date |

### Examples

```typescript
const ctx = {
  record: {
    createdAt: '2024-06-15T10:30:00Z',
    dueDate: '2024-07-15T10:30:00Z',
  },
};

// Current time
logic.evaluateExpression({ $now: true }, ctx);
// '2024-06-20T14:30:00.000Z' (current ISO timestamp)

// Extract date parts
logic.evaluateExpression({ $year: '$createdAt' }, ctx);   // 2024
logic.evaluateExpression({ $month: '$createdAt' }, ctx);  // 6
logic.evaluateExpression({ $day: '$createdAt' }, ctx);    // 15

// Days between
logic.evaluateExpression(
  { $daysBetween: ['$createdAt', '$dueDate'] },
  ctx,
);  // 30

// Add time to date
logic.evaluateExpression(
  { $dateAdd: ['$createdAt', 90, 'day'] },
  ctx,
);  // '2024-09-13T10:30:00.000Z'

logic.evaluateExpression(
  { $dateAdd: ['$createdAt', 3, 'month'] },
  ctx,
);  // '2024-09-15T10:30:00.000Z'
```

### Supported Units for $dateAdd

| Unit | Description |
|------|-------------|
| `'day'` | Calendar days |
| `'month'` | Calendar months |
| `'year'` | Calendar years |
| `'hour'` | Hours |
| `'minute'` | Minutes |

### Invalid Dates

Invalid date strings return `null` instead of throwing:

```typescript
logic.evaluateExpression({ $year: 'not-a-date' }, ctx);  // null
logic.evaluateExpression(
  { $daysBetween: ['invalid', '2024-01-01'] },
  ctx,
);  // null
logic.evaluateExpression(
  { $dateAdd: ['bad-date', 1, 'day'] },
  ctx,
);  // null
```

## Aggregate (5 operators)

Aggregate operators work on groups of records via the `$group` context variable. They are primarily used in derived views with `groupBy`.

| Operator | Shape | Description |
|----------|-------|-------------|
| `$sum` | `'fieldName'` | Sum of field values in group |
| `$avg` | `'fieldName'` | Average of field values |
| `$min` | `'fieldName'` | Minimum value |
| `$max` | `'fieldName'` | Maximum value |
| `$count` | `'*'` or `'fieldName'` | Count of records or non-null values |

### Examples

Aggregate operators expect a `$group` variable in the context containing the grouped records:

```typescript
const groupCtx = {
  record: {},
  vars: {
    $group: [
      { amount: 100, category: 'A' },
      { amount: 250, category: 'A' },
      { amount: 150, category: 'A' },
    ],
  },
};

logic.evaluateExpression({ $sum: 'amount' }, groupCtx);    // 500
logic.evaluateExpression({ $avg: 'amount' }, groupCtx);    // 166.666…
logic.evaluateExpression({ $min: 'amount' }, groupCtx);    // 100
logic.evaluateExpression({ $max: 'amount' }, groupCtx);    // 250
logic.evaluateExpression({ $count: '*' }, groupCtx);       // 3
```

> **Note:** You typically don't construct `$group` contexts manually. The ViewManager builds them automatically when you use `groupBy` in a derived view. See the [Aggregations chapter](../07-aggregations/01-groupby-basics.md).

### Empty Groups

```typescript
const emptyCtx = { record: {}, vars: { $group: [] } };

logic.evaluateExpression({ $sum: 'amount' }, emptyCtx);    // 0
logic.evaluateExpression({ $avg: 'amount' }, emptyCtx);    // 0
logic.evaluateExpression({ $min: 'amount' }, emptyCtx);    // undefined
logic.evaluateExpression({ $max: 'amount' }, emptyCtx);    // undefined
logic.evaluateExpression({ $count: '*' }, emptyCtx);       // 0
```

## Quick Reference Table

| Category | Operators | Count |
|----------|-----------|-------|
| Arithmetic | `$add`, `$subtract`, `$multiply`, `$divide`, `$mod`, `$abs`, `$round`, `$floor`, `$ceil` | 9 |
| Comparison | `$eq`, `$neq`, `$gt`, `$gte`, `$lt`, `$lte`, `$between`, `$in` | 8 |
| Logical | `$and`, `$or`, `$not`, `$cond` | 4 |
| String | `$concat`, `$upper`, `$lower`, `$length`, `$trim`, `$substring` | 6 |
| Date | `$now`, `$year`, `$month`, `$day`, `$daysBetween`, `$dateAdd` | 6 |
| Aggregate | `$sum`, `$avg`, `$min`, `$max`, `$count` | 5 |
| **Total** | | **38** |

## Exercise

Given a record with fields `price`, `quantity`, `discount` (0–1), `taxRate` (0–1), `customerName`, and `orderDate`, write expressions for:

1. **Net total**: `price * quantity * (1 - discount)`
2. **Gross total**: net total * (1 + taxRate), rounded to 2 decimals
3. **Is expensive**: `true` if gross total > 1000, else `false`
4. **Order label**: `"Order for <CUSTOMERNAME>"` (uppercase customer name)
5. **Due date**: 30 days after orderDate

<details>
<summary>Solution</summary>

**1. Net total:**
```json
{
  "$multiply": [
    { "$multiply": ["$price", "$quantity"] },
    { "$subtract": [1, "$discount"] }
  ]
}
```

**2. Gross total (rounded):**
```json
{
  "$round": [
    {
      "$multiply": [
        {
          "$multiply": [
            { "$multiply": ["$price", "$quantity"] },
            { "$subtract": [1, "$discount"] }
          ]
        },
        { "$add": [1, "$taxRate"] }
      ]
    },
    2
  ]
}
```

**3. Is expensive:**
```json
{
  "$cond": [
    {
      "$gt": [
        {
          "$round": [
            {
              "$multiply": [
                {
                  "$multiply": [
                    { "$multiply": ["$price", "$quantity"] },
                    { "$subtract": [1, "$discount"] }
                  ]
                },
                { "$add": [1, "$taxRate"] }
              ]
            },
            2
          ]
        },
        1000
      ]
    },
    true,
    false
  ]
}
```

**4. Order label:**
```json
{ "$concat": ["Order for ", { "$upper": "$customerName" }] }
```

**5. Due date:**
```json
{ "$dateAdd": ["$orderDate", 30, "day"] }
```

</details>

## Summary

- noex-logic has **38 built-in operators** in 6 categories: arithmetic, comparison, logical, string, date, and aggregate
- **Arithmetic**: null is treated as 0; division by zero returns `Infinity` (except 0/0 → 0)
- **Comparison**: `$eq`/`$neq` use strict equality (`===`); `$gt`/`$lt` etc. convert to numbers
- **Logical**: `$and`, `$or`, and `$cond` use **short-circuit evaluation** — unevaluated branches don't execute
- **String**: null is converted to `''` (empty string)
- **Date**: invalid dates return `null`; `$dateAdd` supports `day`, `month`, `year`, `hour`, `minute`
- **Aggregate**: work on `$group` context variable; empty groups return 0 for `$sum`/`$avg`/`$count`, `undefined` for `$min`/`$max`

## API Reference

- [Operators](../../reference/operators.md) — complete operator reference with type signatures

---

Next: [Field References](./02-field-references.md)
