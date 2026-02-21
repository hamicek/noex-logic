# Group Constraints

Record constraints validate one record at a time. But some rules span multiple records: "a customer can have at most 5 unpaid invoices", "total debits must equal total credits per transaction reference", "no more than 3 active tasks per user". These are **group constraints** — they aggregate records by a field and validate the group as a whole.

## What You'll Learn

- How group-scope constraints differ from record-scope constraints
- How `groupBy` partitions records for validation
- How aggregate operators (`$count`, `$sum`, etc.) work in group expressions
- How `validateGroup()` fetches and builds the group
- How insert, update, and delete affect group membership

## Record vs. Group Scope

| Aspect | Record Scope | Group Scope |
|--------|-------------|-------------|
| **Evaluates** | One record | All records sharing a `groupBy` value |
| **Expression context** | `$field` → record field | Aggregate operators (`$count`, `$sum`, etc.) over group |
| **Validation method** | `validateRecord()` (sync) | `validateGroup()` (async) |
| **Use case** | Field-level rules | Cross-record business rules |

```text
Record scope:                       Group scope:
┌──────────────┐                    ┌──────────────┐
│ Record       │                    │ Group        │
│ price: 100   │──► $price > 0?    │ customer: A  │
└──────────────┘    ✓               │ ┌──────────┐ │
                                    │ │ inv #1   │ │
                                    │ │ inv #2   │ │──► count ≤ 5?
                                    │ │ inv #3   │ │    ✓
                                    │ └──────────┘ │
                                    └──────────────┘
```

## Defining a Group Constraint

A group constraint needs `scope: 'group'` and a `groupBy` field:

```typescript
await logic.defineConstraint({
  name: 'max_unpaid_per_customer',
  on: 'invoices',
  scope: 'group',
  groupBy: 'customerId',
  expr: { $lte: [{ $count: '*' }, 5] },
  message: 'A customer can have at most 5 unpaid invoices',
});
```

When validated, the system:

1. Fetches all records from the `invoices` bucket
2. Filters to those with the same `customerId` as the record being validated
3. Builds the group (including the new/updated record)
4. Evaluates the expression — aggregate operators like `{ $count: '*' }` compute over the group
5. If the expression returns `false`, the constraint is violated

## Context Variables

Inside a group-scope expression, two context variables are available:

| Operator | Syntax | Description |
|----------|--------|-------------|
| `$count` | `{ $count: '*' }` | Number of records in the group |
| `$sum` | `{ $sum: 'field' }` | Sum of a field across the group |
| `$avg` | `{ $avg: 'field' }` | Average of a field across the group |
| `$min` | `{ $min: 'field' }` | Minimum value of a field |
| `$max` | `{ $max: 'field' }` | Maximum value of a field |

These aggregate operators work on the group of records collected by the `groupBy` field:

```typescript
// Sum of debits must equal sum of credits per transaction
expr: {
  $eq: [
    { $sum: 'debit' },
    { $sum: 'credit' },
  ],
}
```

Here `{ $sum: 'debit' }` sums the `debit` field across all records in the group.

## Validating Groups

Use `validateGroup()` — it's **async** because it needs to fetch existing records from the store:

```typescript
const newInvoice = { id: 'inv-6', customerId: 'c1', total: 100, status: 'unpaid' };

try {
  await logic.validateGroup('invoices', newInvoice, 'insert');
  await store.bucket('invoices').insert(newInvoice);
} catch (err) {
  if (err instanceof ConstraintViolationError) {
    console.log(err.message);
    // → A customer can have at most 5 unpaid invoices
  }
}
```

### How the Group Is Built

The group includes **what the data would look like after the mutation**:

| Operation | Group composition |
|-----------|-------------------|
| **Insert** | Existing group records + the new record |
| **Update** | Existing group records with the updated record **replacing** the old version |
| **Delete** | Existing group records **without** the deleted record |

This means the constraint validates the **future state**, not the current state.

## Complete Example: Balanced Ledger

A double-entry accounting system where debits must equal credits per transaction reference:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'group-constraints-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('ledger', {
    key: 'id',
    schema: {
      id:    { type: 'string', required: true },
      txRef: { type: 'string', required: true },
      debit: { type: 'number', required: true },
      credit:{ type: 'number', required: true },
    },
  });

  // Debits must equal credits per transaction
  await logic.defineConstraint({
    name: 'balanced_transaction',
    on: 'ledger',
    scope: 'group',
    groupBy: 'txRef',
    expr: {
      $eq: [
        { $sum: 'debit' },
        { $sum: 'credit' },
      ],
    },
    message: 'Total debits must equal total credits per transaction',
  });

  const ledger = store.bucket('ledger');

  // Insert the debit side — group is unbalanced (100 vs 0)
  try {
    await logic.validateGroup(
      'ledger',
      { id: 'e1', txRef: 'TX001', debit: 100, credit: 0 },
      'insert',
    );
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      console.log('First entry rejected (expected):');
      console.log(`  ${err.message}`);
    }
  }

  // Insert both sides together — balanced (100 debit + 100 credit)
  // First insert without validation (bootstrapping), then validate the second
  await ledger.insert({ id: 'e1', txRef: 'TX001', debit: 100, credit: 0 });
  await logic.validateGroup(
    'ledger',
    { id: 'e2', txRef: 'TX001', debit: 0, credit: 100 },
    'insert',
  );
  await ledger.insert({ id: 'e2', txRef: 'TX001', debit: 0, credit: 100 });
  console.log('Balanced transaction TX001 created ✓');

  // Try to add an unbalanced entry to TX001
  try {
    await logic.validateGroup(
      'ledger',
      { id: 'e3', txRef: 'TX001', debit: 50, credit: 0 },
      'insert',
    );
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      console.log(`Adding unbalanced entry rejected: ${err.message}`);
    }
  }

  await logic.destroy();
  await store.stop();
}

main();
```

## Combining Record and Group Constraints

You can have both record-scope and group-scope constraints on the same bucket. Call both validation methods:

```typescript
// Record-scope: individual field validation
await logic.defineConstraint({
  name: 'positive_amount',
  on: 'invoices',
  expr: { $gt: ['$total', 0] },
  message: 'Invoice total must be positive',
});

// Group-scope: cross-record business rule
await logic.defineConstraint({
  name: 'max_unpaid',
  on: 'invoices',
  scope: 'group',
  groupBy: 'customerId',
  expr: { $lte: [{ $count: '*' }, 5] },
  message: 'Max 5 invoices per customer',
});

// Validate both before insert
function validateInvoice(record: Record<string, unknown>) {
  logic.validateRecord('invoices', record, 'insert');       // sync
  return logic.validateGroup('invoices', record, 'insert');  // async
}
```

## Exercise

Define a group constraint on a `tasks` bucket that ensures no user has more than 3 tasks with `status: 'active'`. The constraint should:

1. Group by `assigneeId`
2. Check that `{ $count: '*' }` is at most 3
3. Only apply to `insert` and `update` operations

Hint: the constraint doesn't filter by status — the application layer would pre-filter or you'd rely on all tasks in the group being counted. For status-aware counting, you'd combine this with a view (covered in later chapters).

<details>
<summary>Solution</summary>

```typescript
await logic.defineConstraint({
  name: 'max_active_tasks',
  on: 'tasks',
  scope: 'group',
  groupBy: 'assigneeId',
  expr: { $lte: [{ $count: '*' }, 3] },
  message: 'A user can have at most 3 tasks',
  operations: ['insert', 'update'],
});

// Validate before insert
const task = { id: 't4', assigneeId: 'user1', title: 'New task', status: 'active' };
try {
  await logic.validateGroup('tasks', task, 'insert');
  await store.bucket('tasks').insert(task);
} catch (err) {
  if (err instanceof ConstraintViolationError) {
    console.log(err.message); // A user can have at most 3 tasks
  }
}
```

**Key points:**

- `scope: 'group'` + `groupBy: 'assigneeId'` groups all tasks by assignee
- `{ $count: '*' }` counts records in the group, including the new record
- `operations: ['insert', 'update']` is the default, but being explicit improves readability
- Group constraints count **all** records in the group — for status-aware counting, you'd use a separate approach

</details>

## Summary

- **Group constraints** validate across multiple records sharing a `groupBy` field value
- Define with `scope: 'group'` and `groupBy: 'fieldName'`
- **Aggregate operators** (`{ $count: '*' }`, `{ $sum: 'field' }`, etc.) compute over the group
- **`validateGroup()`** is async — it fetches existing records from the store
- The group reflects the **future state**: inserts add, updates replace, deletes remove
- Combine record and group constraints on the same bucket for comprehensive validation

## API Reference

- [Constraints](../../reference/constraints.md) — `ConstraintDefinition`, `validateGroup()`, group context variables

---

Next: [Constraint Patterns](./03-constraint-patterns.md)
