# First Computed Field

You can evaluate expressions on the fly, but the real power comes from computed fields — values that are **automatically calculated and updated** whenever their dependencies change. In this chapter you'll define your first computed field, insert records, and watch the system recompute values for you.

## What You'll Learn

- What a `ComputedFieldDefinition` is: `depends` + `expr`
- How to define computed fields with `logic.defineComputed()`
- How automatic recomputation works on insert and update
- Why `settle()` is essential before reading computed values
- How to remove computed fields with `logic.dropComputed()`

## The Problem

Consider a line item record with `quantity` and `unitPrice`. You want a `total` field that is always `quantity * unitPrice`. Without computed fields, every code path that inserts or updates a record must remember to calculate `total`:

```typescript
// Every insert must compute total manually
await items.insert({
  id: '1',
  quantity: 5,
  unitPrice: 10,
  total: 5 * 10,  // manual
});

// Every update must recompute total
await items.update('1', {
  quantity: 8,
  total: 8 * 10,  // manual — easy to forget
});
```

With computed fields, you declare the formula once and the system handles it everywhere.

## Defining a Computed Field

A computed field definition has two parts:

| Field | Type | Purpose |
|-------|------|---------|
| `depends` | `string[]` | Which record fields trigger recomputation |
| `expr` | `Expression` | The JSON expression to evaluate |

You register computed fields for a bucket using `logic.defineComputed()`:

```typescript
await logic.defineComputed('items', {
  total: {
    depends: ['quantity', 'unitPrice'],
    expr: { $multiply: ['$quantity', '$unitPrice'] },
  },
});
```

This tells the system: "For every record in the `items` bucket, compute `total` as `quantity * unitPrice`. Recompute whenever `quantity` or `unitPrice` changes."

You can define multiple computed fields at once:

```typescript
await logic.defineComputed('items', {
  subtotal: {
    depends: ['quantity', 'unitPrice'],
    expr: { $multiply: ['$quantity', '$unitPrice'] },
  },
  label: {
    depends: ['name', 'quantity'],
    expr: { $concat: ['$name', ' x', '$quantity'] },
  },
});
```

## Automatic Recomputation

Once computed fields are defined, the system listens to bucket events and recomputes automatically.

### On Insert

When you insert a record, all computed fields for that bucket are evaluated and the record is updated with the computed values:

```text
  store.bucket('items').insert({ id: '1', quantity: 5, unitPrice: 10 })
        │
        ▼
  Store inserts record
  Store emits 'inserted' event
        │
        ▼
  ComputedManager receives event
  Evaluates: { $multiply: ['$quantity', '$unitPrice'] }
  with record { quantity: 5, unitPrice: 10 }
  Result: 50
        │
        ▼
  store.bucket('items').update('1', { total: 50 })
        │
        ▼
  Record is now: { id: '1', quantity: 5, unitPrice: 10, total: 50 }
```

### On Update

When you update a record, the system checks if any dependency field changed. If so, it recomputes:

```text
  store.bucket('items').update('1', { quantity: 8 })
        │
        ▼
  'quantity' is in depends: ['quantity', 'unitPrice']
        │
        ▼
  Recompute: 8 * 10 = 80
  store.bucket('items').update('1', { total: 80 })
```

If you update a field that is **not** a dependency, no recomputation happens:

```typescript
// Updating 'name' doesn't trigger recomputation of 'total'
// because 'name' is not in depends: ['quantity', 'unitPrice']
await items.update('1', { name: 'Gadget' });
// total stays 80 — no unnecessary work
```

## The settle() Pattern

Computed field recomputation is **asynchronous**. After an insert or update, the computed value isn't available immediately — it's processed in the next microtask. Use `settle()` to wait:

```typescript
await store.bucket('items').insert({
  id: '1',
  quantity: 5,
  unitPrice: 10,
});

// ❌ Unreliable — recomputation may not have finished
const record = await store.bucket('items').get('1');
// record.total might still be undefined!

// ✓ Correct — wait for recomputation
await logic.settle();
const record2 = await store.bucket('items').get('1');
// record2.total is guaranteed to be 50
```

This pattern is essential in tests. In production, reactive subscriptions handle the timing naturally.

## Dropping Computed Fields

To remove computed fields from a bucket, use `dropComputed()`:

```typescript
const dropped = await logic.dropComputed('items');
console.log(dropped); // true (fields were defined and are now removed)

// Calling again returns false — nothing to drop
const again = await logic.dropComputed('items');
console.log(again); // false
```

After dropping, new inserts and updates no longer trigger recomputation. Existing computed values in records remain unchanged — they're just regular fields now.

## Complete Example: Simple E-Shop

A complete, working example with a product catalog and computed prices:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  // 1. Start store and logic
  const store = await Store.start({ name: 'eshop' });
  const logic = await Logic.start({ store });

  // 2. Define the products bucket
  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:            { type: 'string', required: true },
      name:          { type: 'string', required: true },
      costPrice:     { type: 'number', required: true },
      marginPercent: { type: 'number', required: true },
    },
  });

  // 3. Define computed fields
  await logic.defineComputed('products', {
    // Selling price: costPrice * (1 + margin/100)
    sellingPrice: {
      depends: ['costPrice', 'marginPercent'],
      expr: {
        $round: [
          { $multiply: [
            '$costPrice',
            { $add: [1, { $divide: ['$marginPercent', 100] }] },
          ]},
          2,
        ],
      },
    },
    // Profit per unit: sellingPrice - costPrice
    profit: {
      depends: ['sellingPrice', 'costPrice'],
      expr: {
        $round: [
          { $subtract: ['$sellingPrice', '$costPrice'] },
          2,
        ],
      },
    },
  });

  const products = store.bucket('products');

  // 4. Insert products — computed fields are calculated automatically
  await products.insert({
    id: 'p1',
    name: 'Basic Widget',
    costPrice: 100,
    marginPercent: 30,
  });

  await products.insert({
    id: 'p2',
    name: 'Pro Widget',
    costPrice: 250,
    marginPercent: 40,
  });

  await logic.settle();

  // 5. Read the computed values
  const p1 = await products.get('p1');
  console.log(`${(p1 as any).name}: cost=${(p1 as any).costPrice}, ` +
    `selling=${(p1 as any).sellingPrice}, profit=${(p1 as any).profit}`);
  // Basic Widget: cost=100, selling=130, profit=30

  const p2 = await products.get('p2');
  console.log(`${(p2 as any).name}: cost=${(p2 as any).costPrice}, ` +
    `selling=${(p2 as any).sellingPrice}, profit=${(p2 as any).profit}`);
  // Pro Widget: cost=250, selling=350, profit=100

  // 6. Update cost — all computed fields recompute automatically
  await products.update('p1', { costPrice: 120 });
  await logic.settle();

  const p1Updated = await products.get('p1');
  console.log(`Updated: selling=${(p1Updated as any).sellingPrice}, ` +
    `profit=${(p1Updated as any).profit}`);
  // Updated: selling=156, profit=36

  // 7. Update margin — recomputes sellingPrice, then profit follows
  await products.update('p2', { marginPercent: 50 });
  await logic.settle();

  const p2Updated = await products.get('p2');
  console.log(`Updated: selling=${(p2Updated as any).sellingPrice}, ` +
    `profit=${(p2Updated as any).profit}`);
  // Updated: selling=375, profit=125

  // 8. Clean up
  await logic.destroy();
  await store.stop();
}

main();
```

Notice how `profit` depends on `sellingPrice`, which is itself a computed field. The system determines the correct computation order automatically: first `sellingPrice`, then `profit`.

## Exercise

Create a computed field setup for an `employees` bucket with fields `hoursWorked`, `hourlyRate`, and `overtimeHours`. Define three computed fields:

1. **`basePay`**: `hoursWorked * hourlyRate`
2. **`overtimePay`**: `overtimeHours * hourlyRate * 1.5`
3. **`totalPay`**: `basePay + overtimePay`

Write the `defineComputed()` call. Pay attention to dependency ordering — `totalPay` depends on computed fields, not source fields.

<details>
<summary>Solution</summary>

```typescript
await logic.defineComputed('employees', {
  basePay: {
    depends: ['hoursWorked', 'hourlyRate'],
    expr: { $multiply: ['$hoursWorked', '$hourlyRate'] },
  },
  overtimePay: {
    depends: ['overtimeHours', 'hourlyRate'],
    expr: { $multiply: [{ $multiply: ['$overtimeHours', '$hourlyRate'] }, 1.5] },
  },
  totalPay: {
    depends: ['basePay', 'overtimePay'],
    expr: { $add: ['$basePay', '$overtimePay'] },
  },
});
```

**Key points:**

- `basePay` and `overtimePay` depend only on source fields — they can compute in any order relative to each other.
- `totalPay` depends on `basePay` and `overtimePay` — the system detects this and computes it last.
- If you insert `{ hoursWorked: 40, hourlyRate: 25, overtimeHours: 5 }`, after `settle()`:
  - `basePay` = 40 * 25 = 1000
  - `overtimePay` = 5 * 25 * 1.5 = 187.5
  - `totalPay` = 1000 + 187.5 = 1187.5

</details>

## Summary

- A **computed field** has `depends` (which fields trigger recomputation) and `expr` (the JSON expression to evaluate)
- `logic.defineComputed(bucket, fields)` registers computed fields for a bucket
- Recomputation happens **automatically** on insert and when a dependency field is updated
- Non-dependency updates do **not** trigger recomputation — no wasted work
- Computed fields can depend on other computed fields — the system sorts them topologically
- `settle()` waits for all pending recomputations — **essential** before reading computed values in tests
- `dropComputed(bucket)` removes the computed field definitions — existing values remain in records
- Recomputation is **asynchronous** — the computed update happens in the next microtask after the original mutation

## API Reference

- [Computed Fields](../../reference/computed-fields.md) — `defineComputed()`, `dropComputed()`, `ComputedFieldDefinition`

---

Next: [Operator Categories](../03-expression-language/01-operator-categories.md)
