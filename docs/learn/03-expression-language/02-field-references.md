# Field References

You've seen field references like `'$price'` throughout the previous chapters. They look simple, but there are several patterns and behaviors worth understanding in depth — dot-path access, undefined handling, and context variables.

## What You'll Learn

- How simple field references resolve against the record
- How dot-path references access nested objects
- What happens when a field doesn't exist (undefined behavior)
- How context variables (`vars`) override record fields
- The difference between a field reference and a literal string

## Simple References

A field reference is a string that starts with `$`. It reads a value from the current record:

```typescript
const ctx = { record: { name: 'Alice', age: 30, active: true } };

logic.evaluateExpression('$name', ctx);    // 'Alice'
logic.evaluateExpression('$age', ctx);     // 30
logic.evaluateExpression('$active', ctx);  // true
```

The dollar sign is stripped and the remainder is used as the key:

```text
  '$name'  →  strip '$'  →  'name'  →  record['name']  →  'Alice'
```

## Dot-Path References

A dot in the reference navigates into nested objects:

```typescript
const ctx = {
  record: {
    address: {
      street: 'Main St 42',
      city: 'Prague',
      geo: {
        lat: 50.075,
        lng: 14.437,
      },
    },
  },
};

logic.evaluateExpression('$address.city', ctx);     // 'Prague'
logic.evaluateExpression('$address.street', ctx);   // 'Main St 42'
logic.evaluateExpression('$address.geo.lat', ctx);  // 50.075
```

Each dot splits the path into segments. The evaluator walks the object tree step by step:

```text
  '$address.geo.lat'
       │
       ├─ record['address']       →  { street: …, city: …, geo: { lat: 50.075, … } }
       ├─ ['address']['geo]       →  { lat: 50.075, lng: 14.437 }
       └─ ['address']['geo']['lat']  →  50.075
```

## Undefined Behavior

When a field doesn't exist, the result is `undefined` — no error is thrown:

```typescript
const ctx = { record: { name: 'Alice' } };

logic.evaluateExpression('$missing', ctx);  // undefined
```

The same applies for broken paths — if any segment in a dot-path is `null`, `undefined`, or not an object, the result is `undefined`:

```typescript
const ctx = { record: { name: 'Alice' } };

// 'address' doesn't exist, so 'address.city' is undefined
logic.evaluateExpression('$address.city', ctx);  // undefined

// Even deeply nested broken paths
logic.evaluateExpression('$a.b.c.d', ctx);  // undefined
```

```typescript
const ctx = { record: { address: null } };

// address is null, can't access .city
logic.evaluateExpression('$address.city', ctx);  // undefined
```

### Undefined in Operators

When `undefined` flows into operators, it behaves like other falsy values:

```typescript
const ctx = { record: {} };

// Arithmetic: undefined → 0
logic.evaluateExpression({ $add: ['$missing', 5] }, ctx);  // 5

// String: undefined → ''
logic.evaluateExpression(
  { $concat: ['Hello ', '$missing', '!'] },
  ctx,
);  // 'Hello !'

// Comparison: undefined === undefined
logic.evaluateExpression({ $eq: ['$a', '$b'] }, ctx);  // true (both undefined)
```

## Context Variables

The `EvalContext` has an optional `vars` field. Variables are accessible via `$`-prefixed references, just like record fields:

```typescript
const ctx = {
  record: { price: 100 },
  vars: { taxRate: 0.21, label: 'Premium' },
};

logic.evaluateExpression('$taxRate', ctx);  // 0.21 (from vars)
logic.evaluateExpression('$label', ctx);    // 'Premium' (from vars)
logic.evaluateExpression('$price', ctx);    // 100 (from record)
```

### Vars Take Precedence

When a key exists in both `vars` and `record`, `vars` wins:

```typescript
const ctx = {
  record: { multiplier: 2 },
  vars: { multiplier: 10 },
};

logic.evaluateExpression('$multiplier', ctx);  // 10 (vars overrides record)
```

This is how the system injects special values — for example, the `$group` variable used by aggregate operators:

```typescript
const ctx = {
  record: {},
  vars: {
    $group: [
      { amount: 100 },
      { amount: 200 },
    ],
  },
};

logic.evaluateExpression({ $sum: 'amount' }, ctx);  // 300
```

## Field Reference vs Literal String

A common source of confusion: strings with `$` are references, strings without `$` are literals:

```typescript
const ctx = { record: { name: 'Alice' } };

logic.evaluateExpression('$name', ctx);  // 'Alice' (field value)
logic.evaluateExpression('name', ctx);   // 'name'  (the string itself)
```

This distinction matters everywhere — in operator arguments, `$concat` parts, and `$cond` branches:

```typescript
const ctx = { record: { status: 'active' } };

// $eq compares the VALUE of status with the STRING 'active'
logic.evaluateExpression({ $eq: ['$status', 'active'] }, ctx);  // true

// If you accidentally put $ on both sides:
logic.evaluateExpression({ $eq: ['$status', '$active'] }, ctx);
// Compares record.status ('active') with record.active (undefined) → false
```

## Complete Example: Working with Nested Objects

A real-world example working with a nested customer record:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start();
  const logic = await Logic.start({ store });

  const customer = {
    record: {
      name: 'Acme Corp',
      contact: {
        email: 'info@acme.com',
        phone: '+420 123 456 789',
        address: {
          city: 'Prague',
          country: 'CZ',
        },
      },
      billing: {
        plan: 'enterprise',
        monthlyRate: 999,
        discount: 0.15,
      },
    },
  };

  // Access nested fields
  const city = logic.evaluateExpression('$contact.address.city', customer);
  console.log('City:', city);  // 'Prague'

  // Use nested fields in expressions
  const effectiveRate = logic.evaluateExpression(
    {
      $round: [
        { $multiply: [
          '$billing.monthlyRate',
          { $subtract: [1, '$billing.discount'] },
        ]},
        2,
      ],
    },
    customer,
  );
  console.log('Effective rate:', effectiveRate);  // 849.15

  // Conditional based on nested field
  const tier = logic.evaluateExpression(
    { $cond: [
      { $eq: ['$billing.plan', 'enterprise'] },
      'Priority Support',
      'Standard Support',
    ]},
    customer,
  );
  console.log('Support:', tier);  // 'Priority Support'

  // Combine fields from different nesting levels
  const summary = logic.evaluateExpression(
    { $concat: [
      '$name',
      ' (',
      '$contact.address.city',
      ', ',
      '$contact.address.country',
      ')',
    ]},
    customer,
  );
  console.log('Summary:', summary);  // 'Acme Corp (Prague, CZ)'

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Given the following context:

```typescript
const ctx = {
  record: {
    user: {
      name: 'Bob',
      settings: {
        theme: 'dark',
        language: 'en',
      },
    },
    order: {
      items: 3,
      total: 150,
    },
  },
  vars: {
    shippingCost: 9.99,
    freeShippingThreshold: 100,
  },
};
```

Write expressions for:

1. **User's theme**: read `user.settings.theme`
2. **Grand total**: `order.total + shippingCost` (from vars)
3. **Free shipping?**: `true` if `order.total >= freeShippingThreshold`, else `false`
4. **Greeting**: `"Hello, Bob! Your order: 3 items"` (use `$concat` with nested refs)

<details>
<summary>Solution</summary>

**1. User's theme:**
```json
"$user.settings.theme"
```
Result: `'dark'`

**2. Grand total:**
```json
{ "$add": ["$order.total", "$shippingCost"] }
```
Result: `159.99`

**3. Free shipping?:**
```json
{
  "$cond": [
    { "$gte": ["$order.total", "$freeShippingThreshold"] },
    true,
    false
  ]
}
```
Result: `true` (150 >= 100)

**4. Greeting:**
```json
{ "$concat": ["Hello, ", "$user.name", "! Your order: ", "$order.items", " items"] }
```
Result: `'Hello, Bob! Your order: 3 items'`

</details>

## Summary

- Field references start with `$` — `'$name'` reads `record.name`
- Dot-path references navigate nested objects — `'$address.city'` reads `record.address.city`
- Missing fields return `undefined` — no error is thrown
- Broken paths (null or non-object intermediate) also return `undefined`
- `vars` in `EvalContext` provide extra variables accessible via `$`-prefixed references
- When a key exists in both `vars` and `record`, `vars` takes precedence
- Strings without `$` are literal strings, not field references — `'name'` ≠ `'$name'`

## API Reference

- [Expression Evaluator](../../reference/expression-evaluator.md) — `evaluateExpression()`, `Expression`, `EvalContext`

---

Next: [Nesting and Composition](./03-nesting-and-composition.md)
