# Operators

> Complete reference for all 33 built-in operators — arithmetic, comparison, logical, string, date, and aggregate functions for the expression evaluator.

## Import

```typescript
import { createEvaluator, registerBuiltinOperators } from '@hamicek/noex-logic';
```

All built-in operators are automatically registered when using `createEvaluator()` or `Logic.start()`. For manual registration on a bare `ExpressionEvaluator`, call `registerBuiltinOperators(evaluator)`.

---

## Arithmetic

### $add

```
{ $add: [a, b] } → number
```

Adds two values. Both operands are coerced to numbers.

| Input | Output | Notes |
|-------|--------|-------|
| `[3, 4]` | `7` | |
| `['$price', '$tax']` | sum of fields | Field references evaluated first |
| `[null, 5]` | `5` | `null` → `0` |
| `[undefined, 5]` | `5` | `undefined` → `0` |

**Type coercion:** `null`/`undefined` → `0`, `NaN` → `0`.

---

### $subtract

```
{ $subtract: [a, b] } → number
```

Subtracts `b` from `a`.

| Input | Output |
|-------|--------|
| `[10, 3]` | `7` |
| `[null, 5]` | `-5` |

---

### $multiply

```
{ $multiply: [a, b] } → number
```

Multiplies two values.

| Input | Output |
|-------|--------|
| `[3, 4]` | `12` |
| `[0, 100]` | `0` |

---

### $divide

```
{ $divide: [a, b] } → number
```

Divides `a` by `b`.

| Input | Output | Notes |
|-------|--------|-------|
| `[10, 2]` | `5` | |
| `[7, 0]` | `Infinity` | Positive divided by zero |
| `[-7, 0]` | `-Infinity` | Negative divided by zero |
| `[0, 0]` | `0` | Zero divided by zero |

---

### $mod

```
{ $mod: [a, b] } → number
```

Returns the remainder of `a / b`.

| Input | Output | Notes |
|-------|--------|-------|
| `[10, 3]` | `1` | |
| `[10, 0]` | `0` | Modulo by zero → `0` |

---

### $abs

```
{ $abs: value } → number
```

Returns the absolute value.

| Input | Output |
|-------|--------|
| `-5` | `5` |
| `5` | `5` |
| `null` | `0` |

---

### $round

```
{ $round: value } → number
{ $round: [value, decimals] } → number
```

Rounds a value. When `decimals` is provided, rounds to that many decimal places.

| Input | Output | Notes |
|-------|--------|-------|
| `3.7` | `4` | No decimals → nearest integer |
| `[3.456, 2]` | `3.46` | Round to 2 decimal places |
| `[3.456, 0]` | `3` | Explicit 0 decimals |

---

### $floor

```
{ $floor: value } → number
```

Rounds down to the nearest integer.

| Input | Output |
|-------|--------|
| `3.7` | `3` |
| `-3.2` | `-4` |

---

### $ceil

```
{ $ceil: value } → number
```

Rounds up to the nearest integer.

| Input | Output |
|-------|--------|
| `3.2` | `4` |
| `-3.7` | `-3` |

---

## Comparison

### $eq

```
{ $eq: [a, b] } → boolean
```

Strict equality (`===`). No type coercion — `1` and `'1'` are **not** equal.

| Input | Output |
|-------|--------|
| `[1, 1]` | `true` |
| `[1, '1']` | `false` |
| `[null, null]` | `true` |

---

### $neq

```
{ $neq: [a, b] } → boolean
```

Strict inequality (`!==`).

| Input | Output |
|-------|--------|
| `[1, 2]` | `true` |
| `[1, 1]` | `false` |

---

### $gt

```
{ $gt: [a, b] } → boolean
```

Greater than. Both values are coerced to numbers via `Number()`.

| Input | Output |
|-------|--------|
| `[5, 3]` | `true` |
| `[3, 5]` | `false` |
| `[3, 3]` | `false` |

---

### $gte

```
{ $gte: [a, b] } → boolean
```

Greater than or equal. Numeric coercion.

| Input | Output |
|-------|--------|
| `[5, 3]` | `true` |
| `[3, 3]` | `true` |

---

### $lt

```
{ $lt: [a, b] } → boolean
```

Less than. Numeric coercion.

| Input | Output |
|-------|--------|
| `[3, 5]` | `true` |
| `[5, 3]` | `false` |

---

### $lte

```
{ $lte: [a, b] } → boolean
```

Less than or equal. Numeric coercion.

| Input | Output |
|-------|--------|
| `[3, 5]` | `true` |
| `[3, 3]` | `true` |

---

### $between

```
{ $between: [value, min, max] } → boolean
```

Checks if `value` is within `[min, max]` (inclusive). All values are coerced to numbers.

| Input | Output |
|-------|--------|
| `[5, 1, 10]` | `true` |
| `[1, 1, 10]` | `true` (inclusive) |
| `[10, 1, 10]` | `true` (inclusive) |
| `[0, 1, 10]` | `false` |

---

### $in

```
{ $in: [value, [...options]] } → boolean
```

Checks if `value` is included in the options array. Uses strict equality (`===`) via `Array.includes()`.

| Input | Output |
|-------|--------|
| `['a', ['a', 'b', 'c']]` | `true` |
| `['d', ['a', 'b', 'c']]` | `false` |
| `[1, [1, 2, 3]]` | `true` |

**Example:**

```typescript
{ $in: ['$status', ['active', 'pending']] }
```

---

## Logical

### $and

```
{ $and: [...conditions] } → boolean
```

Returns `true` if **all** conditions are truthy. Uses short-circuit evaluation — stops at the first falsy value.

| Input | Output |
|-------|--------|
| `[true, true]` | `true` |
| `[true, false]` | `false` |
| `[true, true, true]` | `true` |
| `[]` | `true` (vacuous truth) |

**Truthiness:** Standard JavaScript `Boolean()` coercion — `0`, `''`, `null`, `undefined`, `false`, `NaN` are falsy.

---

### $or

```
{ $or: [...conditions] } → boolean
```

Returns `true` if **any** condition is truthy. Uses short-circuit evaluation — stops at the first truthy value.

| Input | Output |
|-------|--------|
| `[false, true]` | `true` |
| `[false, false]` | `false` |
| `[]` | `false` |

---

### $not

```
{ $not: condition } → boolean
```

Logical negation.

| Input | Output |
|-------|--------|
| `true` | `false` |
| `false` | `true` |
| `0` | `true` |
| `''` | `true` |

---

### $cond

```
{ $cond: [condition, thenExpr, elseExpr] } → unknown
```

Conditional (ternary) expression. Only the chosen branch is evaluated.

| Input | Output | Notes |
|-------|--------|-------|
| `[true, 'yes', 'no']` | `'yes'` | Truthy → then |
| `[false, 'yes', 'no']` | `'no'` | Falsy → else |

**Example:**

```typescript
{
  $cond: [
    { $gt: ['$age', 18] },
    'adult',
    'minor',
  ]
}
```

---

## String

### $concat

```
{ $concat: [...parts] } → string
```

Concatenates all parts into a single string. Each part is converted to string.

| Input | Output | Notes |
|-------|--------|-------|
| `['hello', ' ', 'world']` | `'hello world'` | |
| `['price: ', 42]` | `'price: 42'` | Numbers → string |
| `[null, 'x']` | `'x'` | `null` → `''` |

---

### $upper

```
{ $upper: value } → string
```

Converts to uppercase.

| Input | Output |
|-------|--------|
| `'hello'` | `'HELLO'` |
| `null` | `''` |

---

### $lower

```
{ $lower: value } → string
```

Converts to lowercase.

| Input | Output |
|-------|--------|
| `'HELLO'` | `'hello'` |

---

### $length

```
{ $length: value } → number
```

Returns the string length.

| Input | Output |
|-------|--------|
| `'hello'` | `5` |
| `''` | `0` |
| `null` | `0` |

---

### $trim

```
{ $trim: value } → string
```

Removes leading and trailing whitespace.

| Input | Output |
|-------|--------|
| `'  hello  '` | `'hello'` |
| `null` | `''` |

---

### $substring

```
{ $substring: [value, start] } → string
{ $substring: [value, start, length] } → string
```

Extracts a substring. Uses JavaScript's `String.substring(start, start + length)`.

| Input | Output | Notes |
|-------|--------|-------|
| `['hello', 1]` | `'ello'` | From index 1 to end |
| `['hello', 1, 3]` | `'ell'` | 3 characters from index 1 |
| `['hello', 0, 2]` | `'he'` | First 2 characters |

---

## Date

All date operators work with ISO 8601 date strings, JavaScript `Date` instances, or numeric timestamps.

### $now

```
{ $now: true } → string
```

Returns the current date and time as an ISO 8601 string.

| Input | Output |
|-------|--------|
| `true` | `'2024-01-15T10:30:00.000Z'` (current time) |

---

### $year

```
{ $year: dateValue } → number | null
```

Extracts the year from a date value.

| Input | Output |
|-------|--------|
| `'2024-06-15'` | `2024` |
| `'invalid'` | `null` |

---

### $month

```
{ $month: dateValue } → number | null
```

Extracts the month (1–12) from a date value.

| Input | Output |
|-------|--------|
| `'2024-06-15'` | `6` |
| `'invalid'` | `null` |

---

### $day

```
{ $day: dateValue } → number | null
```

Extracts the day of the month (1–31) from a date value.

| Input | Output |
|-------|--------|
| `'2024-06-15'` | `15` |
| `'invalid'` | `null` |

---

### $daysBetween

```
{ $daysBetween: [dateA, dateB] } → number | null
```

Returns the number of full days between two dates (`dateB - dateA`). The result is floored to an integer.

| Input | Output | Notes |
|-------|--------|-------|
| `['2024-01-01', '2024-01-10']` | `9` | B - A |
| `['2024-01-10', '2024-01-01']` | `-9` | Negative if B < A |
| `['invalid', '2024-01-01']` | `null` | Invalid date |

---

### $dateAdd

```
{ $dateAdd: [date, amount, unit] } → string | null
```

Adds a time amount to a date and returns the result as an ISO 8601 string.

**Supported units:**

| Unit | Description |
|------|-------------|
| `'day'` | Calendar days |
| `'month'` | Calendar months |
| `'year'` | Calendar years |
| `'hour'` | Hours |
| `'minute'` | Minutes |

| Input | Output |
|-------|--------|
| `['2024-01-15', 10, 'day']` | `'2024-01-25T...'` |
| `['2024-01-15', 2, 'month']` | `'2024-03-15T...'` |
| `['2024-01-15', -1, 'year']` | `'2023-01-15T...'` |
| `['invalid', 1, 'day']` | `null` |

**Throws:** `Error` if the unit is not recognized.

**Example:**

```typescript
{
  $dateAdd: ['$createdAt', 30, 'day']
}
// Adds 30 days to the createdAt field
```

---

## Aggregate

Aggregate operators are designed for use with `groupBy` in derived views. They operate on the array of records available in `ctx.vars['$group']`. When no group context is available, they fall back to operating on the single current record.

**Field resolution:** Aggregate operators accept a field name string (not an expression). Aliased fields with dot notation (e.g., `'o.total'`) are supported — the alias prefix is stripped to look up the field in group records.

**Null handling:** `null` and `undefined` values are excluded from calculations.

### $sum

```
{ $sum: field } → number
```

Returns the sum of all numeric values for the given field across the group.

| Context | Input | Output | Notes |
|---------|-------|--------|-------|
| Group: `[{x:1},{x:2},{x:3}]` | `'x'` | `6` | |
| Group: `[{x:1},{x:null},{x:3}]` | `'x'` | `4` | null excluded |
| Group: `[]` | `'x'` | `0` | Empty group |
| No group, record: `{x:5}` | `'x'` | `5` | Single record |

---

### $avg

```
{ $avg: field } → number
```

Returns the average of all numeric values for the given field.

| Context | Input | Output | Notes |
|---------|-------|--------|-------|
| Group: `[{x:2},{x:4},{x:6}]` | `'x'` | `4` | |
| Group: `[{x:2},{x:null}]` | `'x'` | `2` | null excluded from count |
| Group: `[]` | `'x'` | `0` | Empty group |

---

### $min

```
{ $min: field } → number | undefined
```

Returns the minimum numeric value for the given field.

| Context | Input | Output | Notes |
|---------|-------|--------|-------|
| Group: `[{x:3},{x:1},{x:2}]` | `'x'` | `1` | |
| Group: `[]` | `'x'` | `undefined` | Empty group |

---

### $max

```
{ $max: field } → number | undefined
```

Returns the maximum numeric value for the given field.

| Context | Input | Output | Notes |
|---------|-------|--------|-------|
| Group: `[{x:3},{x:1},{x:2}]` | `'x'` | `3` | |
| Group: `[]` | `'x'` | `undefined` | Empty group |

---

### $count

```
{ $count: field } → number
{ $count: '*' } → number
```

Counts records in the group. When the argument is `'*'`, counts all records. When a field name is given, counts only records where that field is not `null`/`undefined`.

| Context | Input | Output | Notes |
|---------|-------|--------|-------|
| Group: `[{x:1},{x:2},{x:3}]` | `'*'` | `3` | Total count |
| Group: `[{x:1},{x:null},{x:3}]` | `'x'` | `2` | Non-null count |
| Group: `[]` | `'*'` | `0` | Empty group |
| No group | `'*'` | `1` | Single record |

**Example in a derived view:**

```typescript
await logic.defineView({
  name: 'categoryCounts',
  from: { p: 'products' },
  groupBy: 'p.category',
  select: {
    category: { $field: 'p.category' },
    count: { $count: '*' },
    avgPrice: { $avg: 'p.price' },
    totalValue: { $sum: 'p.price' },
  },
});
```

---

## See Also

- [Expression Evaluator](./02-expression-evaluator.md) — `ExpressionEvaluator`, `evaluate()`, and `registerOperator()`
- [Expression Validation](./04-expression-validation.md) — compile-time checks for operator names and argument shapes
- [Logic](./01-logic.md) — `logic.evaluateExpression()` convenience method
- **Source:** [`src/expr/operators/`](../../src/expr/operators/)
