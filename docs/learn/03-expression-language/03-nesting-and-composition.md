# Nesting and Composition

You know all 38 operators and how field references work. The real power of the expression language comes from **composing** operators into complex calculations — pricing formulas, conditional logic, dynamic labels. This chapter shows you the patterns.

## What You'll Learn

- How to build multi-step calculations with nested operators
- The `$cond` pattern for conditional business logic
- Real-world pricing formulas: discounts, tax, and rounding
- Dynamic labels combining string and arithmetic operators
- How to keep complex expressions readable

## Composition Principle

Every operator argument can be:

1. A **literal**: `42`, `'active'`, `true`, `null`
2. A **field reference**: `'$price'`, `'$address.city'`
3. **Another operator**: `{ $add: ['$a', '$b'] }`

This means any expression can contain any other expression. There is no special "nesting mode" — it's the same recursive structure all the way down:

```text
  Expression
      │
      ├── Literal
      ├── Field Reference
      └── Operator
            │
            └── arguments are… Expressions!
                    │
                    ├── Literal
                    ├── Field Reference
                    └── Operator
                          └── arguments are… Expressions!
                              └── …and so on
```

## Pattern 1: Multi-Step Calculations

Break complex formulas into conceptual steps. Each step is a nested operator:

```typescript
// Formula: netPrice = unitPrice * quantity * (1 - discountRate)
// Step 1: subtotal = unitPrice * quantity
// Step 2: discountMultiplier = 1 - discountRate
// Step 3: netPrice = subtotal * discountMultiplier

const netPrice = {
  $multiply: [
    { $multiply: ['$unitPrice', '$quantity'] },       // Step 1
    { $subtract: [1, '$discountRate'] },               // Step 2
  ],                                                    // Step 3 = outer $multiply
};

logic.evaluateExpression(netPrice, {
  record: { unitPrice: 200, quantity: 3, discountRate: 0.15 },
});
// 200 * 3 * (1 - 0.15) = 600 * 0.85 = 510
```

## Pattern 2: Conditional Logic with $cond

`$cond` is the if/then/else of expressions. It takes three arguments:

```text
  { $cond: [CONDITION, THEN_EXPRESSION, ELSE_EXPRESSION] }
```

Only the chosen branch is evaluated (short-circuit). Use it for business rules:

```typescript
// Free shipping if subtotal >= 500, otherwise $9.99
const shippingCost = {
  $cond: [
    { $gte: [
      { $multiply: ['$unitPrice', '$quantity'] },
      500,
    ]},
    0,        // free
    9.99,     // standard
  ],
};
```

### Nested $cond (Chaining)

For multiple conditions, nest `$cond` in the else branch — like an `if / else if / else` chain:

```typescript
// Discount tier:
//   quantity >= 100  → 20% discount
//   quantity >= 50   → 10% discount
//   quantity >= 10   → 5% discount
//   otherwise        → no discount
const discountRate = {
  $cond: [
    { $gte: ['$quantity', 100] },
    0.20,
    { $cond: [
      { $gte: ['$quantity', 50] },
      0.10,
      { $cond: [
        { $gte: ['$quantity', 10] },
        0.05,
        0,
      ]},
    ]},
  ],
};

logic.evaluateExpression(discountRate, { record: { quantity: 75 } });
// 0.10 (50 ≤ 75 < 100)
```

## Pattern 3: Complete Pricing Formula

Combining arithmetic, conditions, and rounding into a real invoice line calculation:

```typescript
// Invoice line: compute total with quantity-based discount and tax
const invoiceLineTotal = {
  $round: [
    {
      $multiply: [
        // Net amount: unitPrice * quantity * (1 - discount)
        {
          $multiply: [
            { $multiply: ['$unitPrice', '$quantity'] },
            {
              $subtract: [
                1,
                // Quantity-based discount
                {
                  $cond: [
                    { $gte: ['$quantity', 100] },
                    0.20,
                    { $cond: [
                      { $gte: ['$quantity', 50] },
                      0.10,
                      { $cond: [
                        { $gte: ['$quantity', 10] },
                        0.05,
                        0,
                      ]},
                    ]},
                  ],
                },
              ],
            },
          ],
        },
        // Tax multiplier
        { $add: [1, '$taxRate'] },
      ],
    },
    2,  // round to 2 decimal places
  ],
};

logic.evaluateExpression(invoiceLineTotal, {
  record: { unitPrice: 45, quantity: 75, taxRate: 0.21 },
});
// Step 1: subtotal = 45 * 75 = 3375
// Step 2: discount = 10% (75 >= 50)
// Step 3: net = 3375 * (1 - 0.10) = 3037.5
// Step 4: gross = 3037.5 * 1.21 = 3675.375
// Step 5: round = 3675.38
```

## Pattern 4: Dynamic Labels

String operators combine with arithmetic and conditional operators for formatted output:

```typescript
// Label: "Widget Pro x3 — $749.70 (Free shipping)"
const orderLabel = {
  $concat: [
    '$productName',
    ' x',
    '$quantity',
    ' — $',
    { $multiply: ['$unitPrice', '$quantity'] },
    {
      $cond: [
        { $gte: [{ $multiply: ['$unitPrice', '$quantity'] }, 500] },
        ' (Free shipping)',
        '',
      ],
    },
  ],
};

logic.evaluateExpression(orderLabel, {
  record: { productName: 'Widget Pro', unitPrice: 249.90, quantity: 3 },
});
// 'Widget Pro x3 — $749.7 (Free shipping)'
```

## Pattern 5: Date-Based Business Logic

Combine date operators with comparisons for time-sensitive rules:

```typescript
// Is the invoice overdue? (more than 30 days since issue date)
const isOverdue = {
  $gt: [
    { $daysBetween: ['$issuedAt', { $now: true }] },
    30,
  ],
};

// Payment status label
const paymentStatus = {
  $cond: [
    { $eq: ['$paid', true] },
    'Paid',
    {
      $cond: [
        { $gt: [
          { $daysBetween: ['$issuedAt', { $now: true }] },
          30,
        ]},
        'OVERDUE',
        'Pending',
      ],
    },
  ],
};
```

## Readability Tips

Complex expressions can become hard to read. Here are some strategies:

### 1. Comment the Steps

Add comments in your TypeScript code to document the formula:

```typescript
const grossTotal = {
  $round: [
    {
      $multiply: [
        // Net amount (after discount)
        {
          $multiply: [
            { $multiply: ['$unitPrice', '$quantity'] },  // subtotal
            { $subtract: [1, '$discount'] },              // discount factor
          ],
        },
        // Tax factor
        { $add: [1, '$taxRate'] },
      ],
    },
    2,  // 2 decimal places
  ],
};
```

### 2. Build Up with Variables

In TypeScript, extract sub-expressions into variables:

```typescript
const subtotal = { $multiply: ['$unitPrice', '$quantity'] };

const discountFactor = { $subtract: [1, '$discount'] };

const netAmount = { $multiply: [subtotal, discountFactor] };

const taxFactor = { $add: [1, '$taxRate'] };

const grossTotal = {
  $round: [{ $multiply: [netAmount, taxFactor] }, 2],
};
```

This produces the exact same JSON tree at runtime but reads much better.

### 3. Use Computed Fields for Intermediate Values

Instead of one giant expression, define multiple computed fields that build on each other:

```typescript
await logic.defineComputed('invoiceItems', {
  subtotal: {
    depends: ['unitPrice', 'quantity'],
    expr: { $multiply: ['$unitPrice', '$quantity'] },
  },
  netAmount: {
    depends: ['subtotal', 'discount'],
    expr: { $multiply: ['$subtotal', { $subtract: [1, '$discount'] }] },
  },
  grossTotal: {
    depends: ['netAmount', 'taxRate'],
    expr: { $round: [{ $multiply: ['$netAmount', { $add: [1, '$taxRate'] }] }, 2] },
  },
});
```

Each computed field is small and focused. The system handles the dependency ordering.

## Complete Example: Invoice Line Calculator

A complete example combining all patterns:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start();
  const logic = await Logic.start({ store });

  const line = {
    record: {
      product: 'Ergonomic Keyboard',
      unitPrice: 89.90,
      quantity: 12,
      taxRate: 0.21,
      orderDate: '2024-06-01T00:00:00Z',
    },
  };

  // 1. Subtotal
  const subtotal = { $multiply: ['$unitPrice', '$quantity'] };
  console.log(
    'Subtotal:',
    logic.evaluateExpression(subtotal, line),
  );  // 1078.8

  // 2. Discount rate (quantity-based)
  const discountRate = {
    $cond: [
      { $gte: ['$quantity', 100] }, 0.20,
      { $cond: [
        { $gte: ['$quantity', 50] }, 0.10,
        { $cond: [
          { $gte: ['$quantity', 10] }, 0.05,
          0,
        ]},
      ]},
    ],
  };
  console.log(
    'Discount rate:',
    logic.evaluateExpression(discountRate, line),
  );  // 0.05

  // 3. Net amount
  const netAmount = {
    $multiply: [subtotal, { $subtract: [1, discountRate] }],
  };
  console.log(
    'Net amount:',
    logic.evaluateExpression(netAmount, line),
  );  // 1024.86

  // 4. Gross total (with tax, rounded)
  const grossTotal = {
    $round: [
      { $multiply: [netAmount, { $add: [1, '$taxRate'] }] },
      2,
    ],
  };
  console.log(
    'Gross total:',
    logic.evaluateExpression(grossTotal, line),
  );  // 1240.08

  // 5. Shipping
  const shipping = {
    $cond: [
      { $gte: [subtotal, 500] },
      'Free',
      'Standard ($9.99)',
    ],
  };
  console.log(
    'Shipping:',
    logic.evaluateExpression(shipping, line),
  );  // 'Free'

  // 6. Due date (30 days from order)
  const dueDate = { $dateAdd: ['$orderDate', 30, 'day'] };
  console.log(
    'Due date:',
    logic.evaluateExpression(dueDate, line),
  );  // '2024-07-01T00:00:00.000Z'

  // 7. Label
  const label = {
    $concat: [
      '$product',
      ' x',
      '$quantity',
      ' = $',
      { $round: [grossTotal, 2] },
    ],
  };
  console.log(
    'Label:',
    logic.evaluateExpression(label, line),
  );  // 'Ergonomic Keyboard x12 = $1240.08'

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Build a complete price calculator expression for a subscription service. The record has: `plan` (`'basic'`, `'pro'`, `'enterprise'`), `users` (number), and `annual` (boolean).

Pricing rules:
- Basic: $10/user/month, Pro: $25/user/month, Enterprise: $50/user/month
- Annual billing gets 20% discount
- Round to 2 decimals

Write one expression that returns the monthly cost.

<details>
<summary>Solution</summary>

```typescript
const monthlyCost = {
  $round: [
    {
      $multiply: [
        // Per-user price based on plan
        {
          $cond: [
            { $eq: ['$plan', 'enterprise'] },
            50,
            {
              $cond: [
                { $eq: ['$plan', 'pro'] },
                25,
                10,
              ],
            },
          ],
        },
        // Number of users
        '$users',
        // Annual discount factor
        {
          $cond: [
            { $eq: ['$annual', true] },
            0.80,  // 20% discount
            1,
          ],
        },
      ],
    },
    2,
  ],
};

// Test:
// { plan: 'pro', users: 10, annual: true }
// → 25 * 10 * 0.80 = 200.00

// { plan: 'basic', users: 3, annual: false }
// → 10 * 3 * 1 = 30.00
```

**Note:** This uses nested `$multiply` with three operands via nesting — `$multiply` takes exactly 2 arguments, so you'd actually need to nest:

```typescript
const monthlyCost = {
  $round: [
    {
      $multiply: [
        {
          $multiply: [
            // Per-user price
            {
              $cond: [
                { $eq: ['$plan', 'enterprise'] },
                50,
                { $cond: [
                  { $eq: ['$plan', 'pro'] },
                  25,
                  10,
                ]},
              ],
            },
            '$users',
          ],
        },
        // Annual discount
        { $cond: [{ $eq: ['$annual', true] }, 0.80, 1] },
      ],
    },
    2,
  ],
};
```

</details>

## Summary

- Expressions are **fully composable** — every argument can be a literal, field reference, or another operator
- **Multi-step calculations**: nest operators to build complex formulas step by step
- **$cond chains**: nest `$cond` in the else branch for if/else-if/else logic
- **Dynamic labels**: combine `$concat` with arithmetic and conditional operators
- **Date logic**: combine `$daysBetween`, `$now`, and `$dateAdd` with comparisons
- **Readability**: extract sub-expressions into TypeScript variables, or use computed fields for intermediate values
- `$multiply` takes exactly 2 arguments — for 3+ factors, nest multiple `$multiply` calls

## API Reference

- [Operators](../../reference/operators.md) — complete operator reference
- [Computed Fields](../../reference/computed-fields.md) — `defineComputed()` for intermediate values

---

Next: [Validation](./04-validation.md)
