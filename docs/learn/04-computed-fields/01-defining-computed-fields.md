# Defining Computed Fields

In [Chapter 2.3](../02-getting-started/03-first-computed-field.md) you created your first computed field and saw automatic recomputation in action. This chapter goes deeper into the formal API: the `ComputedFieldDefinition` interface, how `defineComputed()` validates and registers fields, what happens to existing records, and how `dropComputed()` cleans up.

## What You'll Learn

- The `ComputedFieldDefinition` interface: `depends` and `expr`
- How `defineComputed()` validates, sorts, and registers computed fields
- That existing records are recomputed immediately on definition
- How `dropComputed()` detaches listeners while preserving existing values
- Introspection with `getComputed()` and `listComputed()`

## ComputedFieldDefinition

Every computed field is described by two properties:

```typescript
interface ComputedFieldDefinition {
  readonly depends: readonly string[];  // fields that trigger recomputation
  readonly expr: Expression;            // JSON expression to evaluate
}
```

| Property | Type | Purpose |
|----------|------|---------|
| `depends` | `string[]` | Which record fields trigger recomputation when they change |
| `expr` | `Expression` | The JSON expression tree to evaluate against the record |

The `depends` array serves a dual purpose:

1. **Trigger filter** — only updates to fields listed in `depends` cause recomputation
2. **Documentation** — makes it explicit what each computed field reads from

## Registering Computed Fields

Use `logic.defineComputed(bucket, fields)` where `fields` is a map of field names to definitions:

```typescript
await logic.defineComputed('products', {
  sellingPrice: {
    depends: ['costPrice', 'marginPercent'],
    expr: {
      $round: [
        { $multiply: ['$costPrice', { $add: [1, { $divide: ['$marginPercent', 100] }] }] },
        2,
      ],
    },
  },
  profit: {
    depends: ['sellingPrice', 'costPrice'],
    expr: { $subtract: ['$sellingPrice', '$costPrice'] },
  },
});
```

### What Happens Inside defineComputed()

When you call `defineComputed()`, the system performs several steps before the call returns:

```text
  defineComputed('products', fields)
        │
        ▼
  1. Duplicate check
     Already defined for this bucket? → Error
        │
        ▼
  2. Expression validation
     validateExpression() on each field's expr → Error on invalid
        │
        ▼
  3. Topological sort
     Order fields so dependencies come first → CyclicDependencyError on cycles
        │
        ▼
  4. Source field collection
     Identify non-computed dependencies (trigger fields)
        │
        ▼
  5. Event subscription
     Listen to 'inserted' and 'updated' events on the bucket
        │
        ▼
  6. Recompute existing records
     If the bucket has data, compute values for every record
```

This means that **after `defineComputed()` resolves, all existing records already have their computed values**.

### One Definition Per Bucket

Each bucket can have at most one computed fields definition. Calling `defineComputed()` twice for the same bucket throws an error:

```typescript
await logic.defineComputed('products', {
  total: { depends: ['qty', 'price'], expr: { $multiply: ['$qty', '$price'] } },
});

// This throws: "Computed fields already defined for bucket 'products'"
await logic.defineComputed('products', {
  label: { depends: ['name'], expr: { $concat: ['Product: ', '$name'] } },
});
```

If you need to change the definition, drop it first, then redefine:

```typescript
await logic.dropComputed('products');
await logic.defineComputed('products', { /* new definition */ });
```

### Expression Validation

Every expression is validated with `validateExpression()` before registration. If any expression is invalid, the entire `defineComputed()` call fails and no fields are registered:

```typescript
// This throws because $explode is not a known operator
await logic.defineComputed('items', {
  bad: {
    depends: ['x'],
    expr: { $explode: '$x' } as any,
  },
});
// Error: Invalid expression for computed field "bad": Unknown operator: $explode
```

## Recomputing Existing Records

If the bucket already contains records when you call `defineComputed()`, the system recomputes all of them immediately:

```typescript
const items = store.bucket('items');

// Insert records before defining computed fields
await items.insert({ id: '1', qty: 5, price: 10 });
await items.insert({ id: '2', qty: 3, price: 20 });

// Define computed fields — existing records are recomputed
await logic.defineComputed('items', {
  total: { depends: ['qty', 'price'], expr: { $multiply: ['$qty', '$price'] } },
});
await logic.settle();

const r1 = await items.get('1');
// r1.total === 50 — computed even though the record existed before definition

const r2 = await items.get('2');
// r2.total === 60
```

This is important when you add computed fields to an application that already has data.

## Dropping Computed Fields

`logic.dropComputed(bucket)` removes the computed field definition for a bucket:

```typescript
const dropped = await logic.dropComputed('products');
console.log(dropped); // true — definition was removed

const again = await logic.dropComputed('products');
console.log(again);   // false — nothing to drop
```

After dropping:

- **Event listeners are detached** — no more automatic recomputation
- **Existing computed values remain in records** — they become regular fields
- **New inserts/updates are unaffected** — no computed values are added

```typescript
// Before drop: inserting triggers recomputation
await items.insert({ id: '3', qty: 2, price: 15 });
await logic.settle();
// items.get('3') → { id: '3', qty: 2, price: 15, total: 30 }

await logic.dropComputed('items');

// After drop: no recomputation
await items.insert({ id: '4', qty: 1, price: 10 });
await logic.settle();
// items.get('4') → { id: '4', qty: 1, price: 10 } — no 'total' field
```

## Introspection

You can query what computed fields are defined:

```typescript
// Get definition for a specific bucket
const config = logic.getComputed('products');
// { bucket: 'products', fields: { sellingPrice: {...}, profit: {...} } }

// List all computed field configurations
const allConfigs = logic.listComputed();
// [{ bucket: 'products', fields: {...} }, { bucket: 'items', fields: {...} }]
```

## Complete Example: Product Catalog with Margins

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'catalog' });
  const logic = await Logic.start({ store });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      cost:     { type: 'number', required: true },
      discount: { type: 'number', required: true },
    },
  });

  // Define computed fields
  await logic.defineComputed('products', {
    // Price after discount: cost * (1 - discount/100)
    salePrice: {
      depends: ['cost', 'discount'],
      expr: {
        $round: [
          { $multiply: ['$cost', { $subtract: [1, { $divide: ['$discount', 100] }] }] },
          2,
        ],
      },
    },
    // Savings: cost - salePrice
    savings: {
      depends: ['cost', 'salePrice'],
      expr: { $round: [{ $subtract: ['$cost', '$salePrice'] }, 2] },
    },
    // Label: "Product Name (20% off)"
    label: {
      depends: ['name', 'discount'],
      expr: { $concat: ['$name', ' (', '$discount', '% off)'] },
    },
  });

  const products = store.bucket('products');

  // Insert — all three computed fields are calculated
  await products.insert({ id: 'p1', name: 'Laptop', cost: 1200, discount: 15 });
  await products.insert({ id: 'p2', name: 'Mouse', cost: 50, discount: 10 });
  await logic.settle();

  const p1 = await products.get('p1') as any;
  console.log(`${p1.label}: $${p1.salePrice} (save $${p1.savings})`);
  // Laptop (15% off): $1020 (save $180)

  const p2 = await products.get('p2') as any;
  console.log(`${p2.label}: $${p2.salePrice} (save $${p2.savings})`);
  // Mouse (10% off): $45 (save $5)

  // Update discount — recomputes salePrice, savings, and label
  await products.update('p1', { discount: 25 });
  await logic.settle();

  const p1Updated = await products.get('p1') as any;
  console.log(`${p1Updated.label}: $${p1Updated.salePrice} (save $${p1Updated.savings})`);
  // Laptop (25% off): $900 (save $300)

  // Inspect what's defined
  const config = logic.getComputed('products');
  console.log('Computed fields:', Object.keys(config!.fields));
  // Computed fields: ['salePrice', 'savings', 'label']

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Create a computed field setup for an `invoices` bucket with source fields `subtotal` and `taxRate` (as a percentage, e.g., 21 for 21%). Define three computed fields:

1. **`taxAmount`**: `subtotal * taxRate / 100`, rounded to 2 decimal places
2. **`total`**: `subtotal + taxAmount`
3. **`label`**: concatenation of `"Invoice total: "` and the `total` value

Think about which fields each computed field should list in `depends`.

<details>
<summary>Solution</summary>

```typescript
await logic.defineComputed('invoices', {
  taxAmount: {
    depends: ['subtotal', 'taxRate'],
    expr: { $round: [{ $divide: [{ $multiply: ['$subtotal', '$taxRate'] }, 100] }, 2] },
  },
  total: {
    depends: ['subtotal', 'taxAmount'],
    expr: { $add: ['$subtotal', '$taxAmount'] },
  },
  label: {
    depends: ['total'],
    expr: { $concat: ['Invoice total: ', '$total'] },
  },
});
```

**Key points:**

- `taxAmount` depends on source fields `subtotal` and `taxRate`
- `total` depends on source field `subtotal` and computed field `taxAmount`
- `label` depends on computed field `total`
- The system topologically sorts: `taxAmount` → `total` → `label`
- For `{ subtotal: 1000, taxRate: 21 }`:
  - `taxAmount` = 210
  - `total` = 1210
  - `label` = "Invoice total: 1210"

</details>

## Summary

- **`ComputedFieldDefinition`** has `depends` (trigger fields) and `expr` (JSON expression)
- `defineComputed(bucket, fields)` validates expressions, topologically sorts fields, subscribes to events, and recomputes existing records
- Each bucket can have **one** computed fields definition — drop first to redefine
- Invalid expressions cause the entire `defineComputed()` call to fail
- Existing records are **recomputed immediately** when computed fields are defined
- `dropComputed(bucket)` detaches listeners; existing computed values **remain** in records
- `getComputed(bucket)` and `listComputed()` provide introspection

## API Reference

- [Computed Fields](../../reference/computed-fields.md) — `defineComputed()`, `dropComputed()`, `ComputedFieldDefinition`

---

Next: [Dependency Chains](./02-dependency-chains.md)
