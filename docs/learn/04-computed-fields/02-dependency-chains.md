# Dependency Chains

Computed fields can depend on other computed fields. When `profit` reads `sellingPrice`, and `sellingPrice` reads `costPrice` and `marginPercent`, the system needs to compute them in the right order. This chapter explains how the topological sort works, what happens when dependencies form a cycle, and how multi-level chains behave.

## What You'll Learn

- The difference between source dependencies and computed dependencies
- How topological sorting determines computation order (Kahn's algorithm)
- How the system detects and reports cyclic dependencies
- How multi-level dependency chains work in practice
- The dependency graph as a mental model

## Source vs. Computed Dependencies

When you list fields in `depends`, they fall into two categories:

| Category | Example | What it means |
|----------|---------|---------------|
| **Source dependency** | `qty`, `price` | A regular field stored in the record |
| **Computed dependency** | `subtotal`, `profit` | Another computed field defined in the same `defineComputed()` call |

The system treats them differently:

- **Source dependencies** determine when recomputation triggers (insert or update of that field)
- **Computed dependencies** determine computation order (this field must be computed after the one it depends on)

```typescript
await logic.defineComputed('orders', {
  subtotal: {
    depends: ['qty', 'unitPrice'],    // source deps → trigger on qty/unitPrice change
    expr: { $multiply: ['$qty', '$unitPrice'] },
  },
  tax: {
    depends: ['subtotal', 'taxRate'],  // subtotal = computed dep, taxRate = source dep
    expr: { $round: [{ $multiply: ['$subtotal', { $divide: ['$taxRate', 100] }] }, 2] },
  },
  total: {
    depends: ['subtotal', 'tax'],      // both are computed deps
    expr: { $add: ['$subtotal', '$tax'] },
  },
});
```

```text
  Source fields:    qty, unitPrice, taxRate
  Computed fields:  subtotal → tax → total

  Dependency graph:
  ┌──────────┐     ┌──────────┐     ┌──────────┐
  │   qty    │────▶│ subtotal │────▶│   tax    │
  └──────────┘     └──────────┘     └──────────┘
  ┌──────────┐          │                │
  │unitPrice │──────────┘                │
  └──────────┘                           ▼
  ┌──────────┐                     ┌──────────┐
  │ taxRate  │────────────────────▶│  total   │
  └──────────┘                     └──────────┘
                                        ▲
                              subtotal ──┘
```

## Topological Sort

The system uses **Kahn's algorithm** to find a valid computation order. The algorithm:

1. Counts how many computed dependencies each field has (its **in-degree**)
2. Starts with fields that have in-degree 0 (only source dependencies)
3. Processes them one by one, decrementing the in-degree of their dependents
4. When a field's in-degree reaches 0, it's ready to be processed

For the example above:

```text
  Field      In-degree    Depends on (computed only)
  subtotal   0            (none — qty and unitPrice are source fields)
  tax        1            subtotal
  total      2            subtotal, tax

  Processing order:
  1. subtotal (in-degree 0) → decrement tax, total
  2. tax (in-degree 0 now) → decrement total
  3. total (in-degree 0 now)

  Result: [subtotal, tax, total]
```

You don't need to define the fields in the right order — the system sorts them regardless:

```typescript
// These produce the same computation order
await logic.defineComputed('orders', {
  total:    { depends: ['subtotal', 'tax'], expr: ... },    // listed first
  subtotal: { depends: ['qty', 'unitPrice'], expr: ... },   // listed second
  tax:      { depends: ['subtotal', 'taxRate'], expr: ... }, // listed third
});
// Computation order: subtotal → tax → total (same as before)
```

## Cycle Detection

If computed fields form a cycle — A depends on B, B depends on C, C depends on A — the system cannot determine a valid order. This is detected during `defineComputed()` and throws a `CyclicDependencyError`:

```typescript
import { CyclicDependencyError } from '@hamicek/noex-logic';

try {
  await logic.defineComputed('broken', {
    a: { depends: ['b'], expr: { $add: ['$b', 1] } },
    b: { depends: ['c'], expr: { $add: ['$c', 1] } },
    c: { depends: ['a'], expr: { $add: ['$a', 1] } },
  });
} catch (err) {
  if (err instanceof CyclicDependencyError) {
    console.log(err.message);
    // "Cyclic dependency detected among computed fields: a, b, c"
    console.log(err.fields);
    // ['a', 'b', 'c']
  }
}
```

```text
  Cycle detection:
  ┌───┐     ┌───┐     ┌───┐
  │ a │────▶│ b │────▶│ c │
  └───┘     └───┘     └───┘
    ▲                    │
    └────────────────────┘
    CyclicDependencyError!
```

The `CyclicDependencyError` has a `fields` property listing all fields involved in the cycle. This helps you identify which dependency to break.

### Partial Cycles

If only some fields form a cycle, only those are reported. Fields outside the cycle are fine:

```typescript
try {
  await logic.defineComputed('mixed', {
    ok:   { depends: ['x'], expr: '$x' },               // no computed deps
    bad1: { depends: ['bad2'], expr: { $add: ['$bad2', 1] } },
    bad2: { depends: ['bad1'], expr: { $add: ['$bad1', 1] } },
  });
} catch (err) {
  console.log((err as CyclicDependencyError).fields);
  // ['bad1', 'bad2'] — 'ok' is not in the cycle
}
```

However, the entire `defineComputed()` call fails — no fields are registered, including the valid ones.

## Multi-Level Chains in Practice

Here's a real-world example: an HR payroll system with a 4-level dependency chain.

```typescript
await logic.defineComputed('employees', {
  // Level 1: gross salary from hours and rate
  grossSalary: {
    depends: ['hoursWorked', 'hourlyRate'],
    expr: { $multiply: ['$hoursWorked', '$hourlyRate'] },
  },
  // Level 2: tax from gross (simplified 20% flat tax)
  taxAmount: {
    depends: ['grossSalary'],
    expr: { $round: [{ $multiply: ['$grossSalary', 0.2] }, 2] },
  },
  // Level 2: insurance from gross (simplified 11%)
  insuranceAmount: {
    depends: ['grossSalary'],
    expr: { $round: [{ $multiply: ['$grossSalary', 0.11] }, 2] },
  },
  // Level 3: net salary = gross - tax - insurance
  netSalary: {
    depends: ['grossSalary', 'taxAmount', 'insuranceAmount'],
    expr: { $subtract: [{ $subtract: ['$grossSalary', '$taxAmount'] }, '$insuranceAmount'] },
  },
});
```

```text
  Dependency chain:

  hoursWorked ──┐
                ├──▶ grossSalary ──┬──▶ taxAmount ──────┐
  hourlyRate ───┘                  │                     │
                                   ├──▶ insuranceAmount ─┤
                                   │                     │
                                   └─────────────────────┼──▶ netSalary
                                                         │
                                   (grossSalary) ────────┘

  Computation order: grossSalary → taxAmount → insuranceAmount → netSalary
  (taxAmount and insuranceAmount could be in either order — both have in-degree 1
   and become available after grossSalary)
```

When you insert a record:

```typescript
const employees = store.bucket('employees');
await employees.insert({
  id: 'e1',
  name: 'Alice',
  hoursWorked: 160,
  hourlyRate: 50,
});
await logic.settle();

const alice = await employees.get('e1') as any;
console.log(alice.grossSalary);     // 8000
console.log(alice.taxAmount);       // 1600
console.log(alice.insuranceAmount); // 880
console.log(alice.netSalary);       // 5520
```

When you update the hourly rate:

```typescript
await employees.update('e1', { hourlyRate: 55 });
await logic.settle();

const aliceUpdated = await employees.get('e1') as any;
console.log(aliceUpdated.grossSalary);     // 8800  (160 * 55)
console.log(aliceUpdated.taxAmount);       // 1760  (8800 * 0.2)
console.log(aliceUpdated.insuranceAmount); // 968   (8800 * 0.11)
console.log(aliceUpdated.netSalary);       // 6072  (8800 - 1760 - 968)
```

All four computed fields are recalculated in a single pass, in the correct order.

## How Recomputation Uses the Virtual Record

During recomputation, the system doesn't store intermediate results and then re-read them. Instead, it builds a **virtual record** — a copy of the actual record that gets updated as each computed field is evaluated:

```text
  Record: { hoursWorked: 160, hourlyRate: 55 }

  Step 1: virtualRecord = { hoursWorked: 160, hourlyRate: 55 }
          evaluate grossSalary → 8800
          virtualRecord = { hoursWorked: 160, hourlyRate: 55, grossSalary: 8800 }

  Step 2: evaluate taxAmount → 1760  (reads grossSalary from virtualRecord)
          virtualRecord = { ..., grossSalary: 8800, taxAmount: 1760 }

  Step 3: evaluate insuranceAmount → 968
          virtualRecord = { ..., taxAmount: 1760, insuranceAmount: 968 }

  Step 4: evaluate netSalary → 6072  (reads all three from virtualRecord)

  Final: store.update(key, { grossSalary: 8800, taxAmount: 1760,
                             insuranceAmount: 968, netSalary: 6072 })
```

This means there's **one** store update call per record, not one per computed field. All computed values are written in a single batch.

## Exercise

Design computed fields for a `products` bucket with source fields `basePrice`, `markupPercent`, and `taxPercent`. Define:

1. **`markup`**: `basePrice * markupPercent / 100`
2. **`priceBeforeTax`**: `basePrice + markup`
3. **`taxAmount`**: `priceBeforeTax * taxPercent / 100`
4. **`finalPrice`**: `priceBeforeTax + taxAmount`

Draw the dependency graph and determine the topological order. Then write the `defineComputed()` call.

<details>
<summary>Solution</summary>

**Dependency graph:**

```text
  basePrice ──────┬──▶ markup ──▶ priceBeforeTax ──▶ taxAmount ──▶ finalPrice
  markupPercent ──┘                     │                              ▲
  taxPercent ───────────────────────────┼──▶ taxAmount                 │
                                        └─────────────────────────────┘
```

**Topological order:** `markup` → `priceBeforeTax` → `taxAmount` → `finalPrice`

```typescript
await logic.defineComputed('products', {
  markup: {
    depends: ['basePrice', 'markupPercent'],
    expr: { $round: [{ $divide: [{ $multiply: ['$basePrice', '$markupPercent'] }, 100] }, 2] },
  },
  priceBeforeTax: {
    depends: ['basePrice', 'markup'],
    expr: { $add: ['$basePrice', '$markup'] },
  },
  taxAmount: {
    depends: ['priceBeforeTax', 'taxPercent'],
    expr: { $round: [{ $divide: [{ $multiply: ['$priceBeforeTax', '$taxPercent'] }, 100] }, 2] },
  },
  finalPrice: {
    depends: ['priceBeforeTax', 'taxAmount'],
    expr: { $add: ['$priceBeforeTax', '$taxAmount'] },
  },
});
```

For `{ basePrice: 100, markupPercent: 30, taxPercent: 21 }`:
- `markup` = 30
- `priceBeforeTax` = 130
- `taxAmount` = 27.3
- `finalPrice` = 157.3

</details>

## Summary

- Dependencies come in two kinds: **source** (regular record fields) and **computed** (other computed fields in the same definition)
- The system uses **Kahn's algorithm** (topological sort) to determine computation order — you don't need to define fields in the right order
- **`CyclicDependencyError`** is thrown if fields form a circular dependency, with a `fields` array listing the involved fields
- The entire `defineComputed()` call fails atomically on a cycle — no fields are registered
- Multi-level chains work through a **virtual record** that accumulates computed values as each field is evaluated in topological order
- All computed values are written to the store in a **single update** per record

## API Reference

- [Computed Fields](../../reference/computed-fields.md) — `defineComputed()`, `CyclicDependencyError`
- [Dependency Graph](../../reference/dependency-graph.md) — `topologicalSort()`

---

Next: [Recomputation Lifecycle](./03-recomputation-lifecycle.md)
