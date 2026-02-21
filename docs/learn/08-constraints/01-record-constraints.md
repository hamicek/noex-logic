# Record Constraints

Business applications need validation rules: prices must be positive, emails must contain `@`, status must be one of the allowed values. Without a declarative approach, these checks are scattered across handlers, duplicated between insert and update paths, and easy to forget. Constraints let you define the rule **once** and enforce it automatically.

## What You'll Learn

- What a `ConstraintDefinition` is and how to define one
- How `validateRecord()` checks a record against all record-scope constraints
- How `ConstraintViolationError` signals a violation
- How `operations` controls which mutations trigger validation
- How to drop constraints with `dropConstraint()`

## The Concept

A constraint is a **boolean expression** attached to a bucket. Before a mutation (insert, update, or delete) reaches the store, you validate the record against all constraints for that bucket. If any expression evaluates to `false`, a `ConstraintViolationError` is thrown and the mutation is rejected.

```text
  Application                     Logic                        Store
      │                             │                            │
      │  insert { price: -5 }       │                            │
      ├────────────────────────────►│                            │
      │                             │  validateRecord()          │
      │                             │  expr: { $gt: ['$price', 0] }
      │                             │  result: false             │
      │  ConstraintViolationError!  │                            │
      │◄────────────────────────────┤                            │
      │                             │                            │
      │  insert { price: 100 }      │                            │
      ├────────────────────────────►│                            │
      │                             │  validateRecord()          │
      │                             │  result: true ✓            │
      │                             │  ───────────────────────►  │
      │                             │                  stored    │
```

Key point: constraint validation is **on-demand** — you call `validateRecord()` yourself (typically in a server middleware layer) before forwarding the mutation to the store.

## ConstraintDefinition

A constraint definition has these fields:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | `string` | Yes | Unique constraint name |
| `on` | `string` | Yes | Target bucket |
| `expr` | `Expression` | Yes | Boolean expression — must evaluate to `true` for the record to be valid |
| `message` | `string` | Yes | Error message returned on violation |
| `scope` | `'record' \| 'group'` | No | Default: `'record'` |
| `operations` | `('insert' \| 'update' \| 'delete')[]` | No | Default: `['insert', 'update']` |

## Defining a Constraint

Use `logic.defineConstraint()` to register a constraint:

```typescript
await logic.defineConstraint({
  name: 'positive_price',
  on: 'products',
  expr: { $gt: ['$price', 0] },
  message: 'Price must be positive',
});
```

The expression `{ $gt: ['$price', 0] }` is evaluated with the record as context — `$price` resolves to the record's `price` field. If it evaluates to `false` (or a falsy value), the constraint is violated.

## Validating Records

Call `logic.validateRecord()` before each mutation:

```typescript
// This passes — price is positive
logic.validateRecord('products', { id: '1', name: 'Widget', price: 29.99 }, 'insert');

// This throws ConstraintViolationError
logic.validateRecord('products', { id: '2', name: 'Free Item', price: -5 }, 'insert');
```

`validateRecord()` is **synchronous** — it checks all record-scope constraints for the bucket and throws on the first violation.

## Catching Violations

Import `ConstraintViolationError` to handle violations gracefully:

```typescript
import { ConstraintViolationError } from '@hamicek/noex-logic';

try {
  logic.validateRecord('products', record, 'insert');
  await store.bucket('products').insert(record);
} catch (err) {
  if (err instanceof ConstraintViolationError) {
    console.log(`Constraint "${err.constraintName}" violated: ${err.message}`);
    // → Constraint "positive_price" violated: Price must be positive
  }
}
```

The error has two useful properties:

| Property | Type | Description |
|----------|------|-------------|
| `constraintName` | `string` | Name of the violated constraint |
| `message` | `string` | The `message` from the constraint definition |

## Controlling Operations

By default, constraints apply to `insert` and `update`. You can customize this with the `operations` field:

```typescript
// Only validate on insert — allow updates to set any value
await logic.defineConstraint({
  name: 'initial_status',
  on: 'orders',
  expr: { $eq: ['$status', 'draft'] },
  message: 'New orders must start as draft',
  operations: ['insert'],
});

// Also validate on delete (e.g., prevent deleting paid invoices)
await logic.defineConstraint({
  name: 'no_delete_paid',
  on: 'invoices',
  expr: { $ne: ['$status', 'paid'] },
  message: 'Cannot delete paid invoices',
  operations: ['delete'],
});
```

When `operations` doesn't include the current operation, the constraint is silently skipped.

## Dropping Constraints

Remove a constraint with `dropConstraint()`:

```typescript
const dropped = await logic.dropConstraint('positive_price');
console.log(dropped); // true (or false if it didn't exist)
```

## Listing and Getting Constraints

```typescript
// List all constraints
const all = logic.listConstraints();
console.log(all.map(c => c.name)); // ['positive_price', 'initial_status', ...]

// Get a specific constraint
const c = logic.getConstraint('positive_price');
console.log(c?.expr); // { $gt: ['$price', 0] }
```

## Complete Example: Product Validation

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'constraints-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:    { type: 'string', required: true },
      name:  { type: 'string', required: true },
      price: { type: 'number', required: true },
      stock: { type: 'number', required: true },
    },
  });

  // Define constraints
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

  const products = store.bucket('products');

  // Helper: validate then insert
  async function safeInsert(record: Record<string, unknown>) {
    try {
      logic.validateRecord('products', record, 'insert');
      await products.insert(record);
      console.log(`Inserted: ${record.name}`);
    } catch (err) {
      if (err instanceof ConstraintViolationError) {
        console.log(`Rejected "${record.name}": ${err.message}`);
      }
    }
  }

  await safeInsert({ id: '1', name: 'Widget', price: 29.99, stock: 100 });
  // → Inserted: Widget

  await safeInsert({ id: '2', name: 'Gadget', price: -5, stock: 50 });
  // → Rejected "Gadget": Price must be positive

  await safeInsert({ id: '3', name: 'Doohickey', price: 10, stock: -1 });
  // → Rejected "Doohickey": Stock cannot be negative

  // Update validation
  try {
    const updated = { id: '1', name: 'Widget', price: 0, stock: 100 };
    logic.validateRecord('products', updated, 'update');
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      console.log(`Update rejected: ${err.message}`);
      // → Update rejected: Price must be positive
    }
  }

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Define two constraints on an `employees` bucket:

1. **`valid_salary`** — salary must be at least 0 (allow zero for volunteers)
2. **`valid_email`** — email must contain the `@` character (use `{ $contains: ['$email', '@'] }`)

Then write a helper function that validates a record and returns either `{ ok: true }` or `{ ok: false, error: string }`.

<details>
<summary>Solution</summary>

```typescript
await logic.defineConstraint({
  name: 'valid_salary',
  on: 'employees',
  expr: { $gte: ['$salary', 0] },
  message: 'Salary must be at least 0',
});

await logic.defineConstraint({
  name: 'valid_email',
  on: 'employees',
  expr: { $contains: ['$email', '@'] },
  message: 'Email must contain @',
});

function validateEmployee(
  record: Record<string, unknown>,
  operation: 'insert' | 'update' | 'delete',
): { ok: true } | { ok: false; error: string } {
  try {
    logic.validateRecord('employees', record, operation);
    return { ok: true };
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      return { ok: false, error: err.message };
    }
    throw err;
  }
}
```

**Key points:**

- `$gte` with 0 allows zero values (unlike `$gt`)
- `$contains` checks for substring presence
- `validateRecord()` is synchronous — no `await` needed
- Catch `ConstraintViolationError` specifically to distinguish from other errors

</details>

## Summary

- A **constraint** is a boolean expression on a bucket — records must satisfy it before mutations
- **`defineConstraint()`** registers a constraint; **`dropConstraint()`** removes it
- **`validateRecord()`** is synchronous and checks all record-scope constraints for a bucket
- **`ConstraintViolationError`** is thrown on the first violation, with `constraintName` and `message`
- **`operations`** controls which mutations trigger validation (default: `['insert', 'update']`)
- Validation is on-demand — call it in your application layer before forwarding to the store

## API Reference

- [Constraints](../../reference/constraints.md) — `ConstraintDefinition`, `ConstraintViolationError`, `validateRecord()`

---

Next: [Group Constraints](./02-group-constraints.md)
