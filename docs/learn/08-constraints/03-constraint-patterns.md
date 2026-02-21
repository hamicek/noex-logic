# Constraint Patterns

Now that you know how record and group constraints work, let's look at practical patterns you'll use in real applications. This chapter collects proven recipes for common validation scenarios.

## What You'll Learn

- Range and boundary validation patterns
- Enum-like constraints for status fields
- Cross-field validation within a record
- Combining constraints with computed fields
- Building a complete validation layer for an application

## Range Constraints

Ensure a value falls within allowed bounds:

```typescript
// Price between 0.01 and 999999
await logic.defineConstraint({
  name: 'price_range',
  on: 'products',
  expr: {
    $and: [
      { $gte: ['$price', 0.01] },
      { $lte: ['$price', 999999] },
    ],
  },
  message: 'Price must be between 0.01 and 999999',
});

// Discount percentage 0–100
await logic.defineConstraint({
  name: 'valid_discount',
  on: 'products',
  expr: {
    $and: [
      { $gte: ['$discount', 0] },
      { $lte: ['$discount', 100] },
    ],
  },
  message: 'Discount must be between 0 and 100',
});
```

## Enum Constraints

Restrict a field to a set of allowed values:

```typescript
await logic.defineConstraint({
  name: 'valid_status',
  on: 'orders',
  expr: {
    $in: ['$status', ['draft', 'pending', 'paid', 'shipped', 'cancelled']],
  },
  message: 'Status must be one of: draft, pending, paid, shipped, cancelled',
});
```

## Cross-Field Validation

Compare two fields within the same record:

```typescript
// End date must be after start date
await logic.defineConstraint({
  name: 'valid_date_range',
  on: 'events',
  expr: { $gt: ['$endDate', '$startDate'] },
  message: 'End date must be after start date',
});

// Discounted price must be less than original price
await logic.defineConstraint({
  name: 'discount_less_than_original',
  on: 'products',
  expr: { $lt: ['$discountedPrice', '$price'] },
  message: 'Discounted price must be less than the original price',
});
```

## Conditional Constraints

Use `$cond` or `$or` to make constraints conditional:

```typescript
// If status is 'shipped', tracking number is required (non-empty)
await logic.defineConstraint({
  name: 'tracking_required_when_shipped',
  on: 'orders',
  expr: {
    $or: [
      { $ne: ['$status', 'shipped'] },        // not shipped → skip
      { $ne: ['$trackingNumber', ''] },        // shipped → must have tracking
    ],
  },
  message: 'Shipped orders must have a tracking number',
});
```

The pattern is: `$or: [NOT_CONDITION, REQUIRED_CHECK]` — if the condition doesn't apply, the first branch passes and the constraint succeeds.

## Computed Field Validation

Constraints can validate computed fields. Since computed fields are filled in by the Logic layer before you call validate, the constraint sees the computed value:

```typescript
// Define computed field
await logic.defineComputed('order_items', {
  totalPrice: {
    depends: ['qty', 'unitPrice'],
    expr: { $multiply: ['$qty', '$unitPrice'] },
  },
});

// Constrain the computed value
await logic.defineConstraint({
  name: 'max_line_total',
  on: 'order_items',
  expr: { $lte: ['$totalPrice', 100000] },
  message: 'Single line item cannot exceed 100,000',
});
```

The workflow:

1. Insert record with `qty` and `unitPrice`
2. Computed field fills `totalPrice`
3. After `settle()`, validate the record with the computed value
4. If `totalPrice > 100000`, the constraint rejects it

## Operation-Specific Patterns

### Insert-Only Validation

Some rules only apply to new records:

```typescript
// New orders must start as 'draft'
await logic.defineConstraint({
  name: 'initial_draft',
  on: 'orders',
  expr: { $eq: ['$status', 'draft'] },
  message: 'New orders must start as draft',
  operations: ['insert'],
});
```

### Delete Prevention

Prevent deletion of important records:

```typescript
// Cannot delete paid invoices
await logic.defineConstraint({
  name: 'no_delete_paid',
  on: 'invoices',
  expr: { $ne: ['$status', 'paid'] },
  message: 'Cannot delete paid invoices',
  operations: ['delete'],
});
```

## Complete Example: E-Shop Validation Layer

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'constraint-patterns-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      price:    { type: 'number', required: true },
      stock:    { type: 'number', required: true },
      category: { type: 'string', required: true },
    },
  });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:         { type: 'string', required: true },
      customerId: { type: 'string', required: true },
      status:     { type: 'string', required: true },
      total:      { type: 'number', required: true },
    },
  });

  // ── Product constraints ──────────────────────────────────────

  await logic.defineConstraint({
    name: 'positive_price',
    on: 'products',
    expr: { $gt: ['$price', 0] },
    message: 'Price must be positive',
  });

  await logic.defineConstraint({
    name: 'non_negative_stock',
    on: 'products',
    expr: { $gte: ['$stock', 0] },
    message: 'Stock cannot be negative',
  });

  await logic.defineConstraint({
    name: 'valid_category',
    on: 'products',
    expr: {
      $in: ['$category', ['electronics', 'clothing', 'food', 'other']],
    },
    message: 'Invalid product category',
  });

  // ── Order constraints ────────────────────────────────────────

  await logic.defineConstraint({
    name: 'valid_order_status',
    on: 'orders',
    expr: {
      $in: ['$status', ['draft', 'pending', 'paid', 'shipped', 'cancelled']],
    },
    message: 'Invalid order status',
  });

  await logic.defineConstraint({
    name: 'positive_order_total',
    on: 'orders',
    expr: { $gt: ['$total', 0] },
    message: 'Order total must be positive',
  });

  await logic.defineConstraint({
    name: 'initial_draft_status',
    on: 'orders',
    expr: { $eq: ['$status', 'draft'] },
    message: 'New orders must start as draft',
    operations: ['insert'],
  });

  await logic.defineConstraint({
    name: 'max_orders_per_customer',
    on: 'orders',
    scope: 'group',
    groupBy: 'customerId',
    expr: { $lte: [{ $count: '*' }, 10] },
    message: 'A customer can have at most 10 orders',
  });

  // ── Validate helper ──────────────────────────────────────────

  async function validateAndInsert(
    bucket: string,
    record: Record<string, unknown>,
  ) {
    try {
      logic.validateRecord(bucket, record, 'insert');
      await logic.validateGroup(bucket, record, 'insert');
      await store.bucket(bucket).insert(record);
      console.log(`✓ Inserted into ${bucket}: ${record.id}`);
    } catch (err) {
      if (err instanceof ConstraintViolationError) {
        console.log(`✗ Rejected [${err.constraintName}]: ${err.message}`);
      }
    }
  }

  // Test products
  await validateAndInsert('products', {
    id: 'p1', name: 'Laptop', price: 999, stock: 50, category: 'electronics',
  });
  // → ✓ Inserted

  await validateAndInsert('products', {
    id: 'p2', name: 'Free Item', price: 0, stock: 10, category: 'other',
  });
  // → ✗ Rejected [positive_price]: Price must be positive

  await validateAndInsert('products', {
    id: 'p3', name: 'Mystery', price: 10, stock: 5, category: 'mystery',
  });
  // → ✗ Rejected [valid_category]: Invalid product category

  // Test orders
  await validateAndInsert('orders', {
    id: 'o1', customerId: 'c1', status: 'draft', total: 999,
  });
  // → ✓ Inserted

  await validateAndInsert('orders', {
    id: 'o2', customerId: 'c1', status: 'paid', total: 500,
  });
  // → ✗ Rejected [initial_draft_status]: New orders must start as draft

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Design a validation layer for a `reservations` bucket with fields: `id`, `roomId`, `guestName`, `checkIn` (number, timestamp), `checkOut` (number, timestamp), `guests` (number). Define constraints for:

1. **`valid_guest_count`** — guests must be between 1 and 4
2. **`valid_date_range`** — checkOut must be after checkIn
3. **`max_reservations_per_room`** — at most 10 reservations per room (group constraint on `roomId`)

<details>
<summary>Solution</summary>

```typescript
await logic.defineConstraint({
  name: 'valid_guest_count',
  on: 'reservations',
  expr: {
    $and: [
      { $gte: ['$guests', 1] },
      { $lte: ['$guests', 4] },
    ],
  },
  message: 'Guest count must be between 1 and 4',
});

await logic.defineConstraint({
  name: 'valid_date_range',
  on: 'reservations',
  expr: { $gt: ['$checkOut', '$checkIn'] },
  message: 'Check-out must be after check-in',
});

await logic.defineConstraint({
  name: 'max_reservations_per_room',
  on: 'reservations',
  scope: 'group',
  groupBy: 'roomId',
  expr: { $lte: [{ $count: '*' }, 10] },
  message: 'A room can have at most 10 reservations',
});

// Validation helper
async function validateReservation(record: Record<string, unknown>) {
  logic.validateRecord('reservations', record, 'insert');
  await logic.validateGroup('reservations', record, 'insert');
}
```

**Key points:**

- Range: `$and` with `$gte` and `$lte`
- Cross-field: `$gt` comparing two field references
- Group: `scope: 'group'` + `groupBy` + `{ $count: '*' }`
- Always call both `validateRecord()` (sync) and `validateGroup()` (async)

</details>

## Summary

- **Range constraints**: `$and` + `$gte`/`$lte` for min/max boundaries
- **Enum constraints**: `$in` to restrict values to an allowed set
- **Cross-field validation**: compare two `$field` references with comparison operators
- **Conditional constraints**: `$or: [NOT_CONDITION, CHECK]` pattern for "if X then Y"
- **Computed field validation**: constraints can check computed values after `settle()`
- **Operation-specific**: use `operations` to limit when constraints apply (insert-only, delete prevention)
- **Combine record + group constraints** for comprehensive validation

## API Reference

- [Constraints](../../reference/constraints.md) — `ConstraintDefinition`, `ConstraintViolationError`
- [Operators](../../reference/operators.md) — Comparison, logical, and aggregate operators

---

Next: [Reactive Views](../09-reactivity/01-reactive-views.md)
