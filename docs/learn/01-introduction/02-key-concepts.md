# Key Concepts

Before writing code, let's understand the four pillars of noex-logic and how they work together. Each pillar solves a specific class of problem, and they all share the same expression engine.

## What You'll Learn

- The four pillars: Expression Evaluator, Computed Fields, Derived Views, Integrity Constraints
- How expressions are represented as JSON trees (no eval, no parser)
- How the `Logic` class orchestrates all four subsystems
- How noex-logic relates to noex-store
- The role of reactivity — automatic re-evaluation when data changes

## The Four Pillars

```text
┌─────────────────────────────────────────────────────────────┐
│                        Logic                                 │
│                    (orchestrator)                             │
│                                                              │
│   ┌──────────────────────────────────────────────────────┐  │
│   │             Expression Evaluator                      │  │
│   │                                                       │  │
│   │   Shared engine for evaluating JSON expression trees  │  │
│   │   { $add: [1, 2] }  →  3                              │  │
│   │   '$price'  →  record.price                           │  │
│   └───────┬──────────────┬──────────────┬────────────────┘  │
│           │              │              │                    │
│           ▼              ▼              ▼                    │
│   ┌─────────────┐ ┌───────────┐ ┌──────────────┐           │
│   │  Computed   │ │  Derived  │ │  Integrity   │           │
│   │  Fields     │ │  Views    │ │  Constraints │           │
│   │             │ │           │ │              │           │
│   │  "What to   │ │ "What to  │ │ "What must   │           │
│   │  calculate" │ │  query"   │ │  be true"    │           │
│   └─────────────┘ └───────────┘ └──────────────┘           │
│                                                              │
│                     ┌───────────┐                           │
│                     │ noex-store│                           │
│                     │ (data)    │                           │
│                     └───────────┘                           │
└─────────────────────────────────────────────────────────────┘
```

### Pillar 1: Expression Evaluator

The expression evaluator is the shared computation engine. It takes a JSON expression tree and a context (the current record), and produces a result.

**Expressions are JSON — not strings:**

```typescript
// This is NOT how noex-logic works:
const expr = 'price * quantity';  // ❌ String — needs a parser, prone to injection

// This IS how noex-logic works:
const expr = { $multiply: ['$price', '$quantity'] };  // ✓ JSON tree — structured, safe, validatable
```

An expression is one of:
- A **literal**: `42`, `'hello'`, `true`, `null`
- A **field reference**: `'$price'` (reads `price` from the current record)
- An **operator**: `{ $add: [1, 2] }` (a single-key object with a `$`-prefixed operator name)

Operators can nest to any depth:

```typescript
// (price + tax) * quantity
{ $multiply: [{ $add: ['$price', '$tax'] }, '$quantity'] }
```

The evaluator provides 30+ built-in operators across 6 categories:

| Category | Examples | Purpose |
|----------|----------|---------|
| Arithmetic | `$add`, `$multiply`, `$round` | Math operations |
| Comparison | `$eq`, `$gt`, `$between`, `$in` | Value comparisons |
| Logical | `$and`, `$or`, `$not`, `$cond` | Boolean logic and branching |
| String | `$concat`, `$upper`, `$trim`, `$substring` | Text manipulation |
| Date | `$now`, `$year`, `$daysBetween`, `$dateAdd` | Date operations |
| Aggregate | `$sum`, `$avg`, `$min`, `$max`, `$count` | Group computations |

### Pillar 2: Computed Fields

A computed field is a value that is automatically calculated from other fields in the same record. You declare the formula once, and the system recomputes it whenever a dependency changes.

```typescript
await logic.defineComputed('orders', {
  total: {
    depends: ['qty', 'unitPrice'],
    expr: { $multiply: ['$qty', '$unitPrice'] },
  },
});
```

When you insert or update a record in the `orders` bucket, the `total` field is automatically computed. No write path can forget to recalculate it.

Computed fields can depend on other computed fields:

```text
  qty, unitPrice
        │
        ▼
  ┌──────────┐
  │  total   │  = qty * unitPrice
  └────┬─────┘
       │
       ▼
  ┌──────────┐
  │  taxed   │  = total * (1 + taxRate)
  └──────────┘
```

The system detects the dependency order (topological sort) and computes fields in the correct sequence. Circular dependencies are detected and rejected with a `CyclicDependencyError`.

### Pillar 3: Derived Views

A derived view is a declarative query across one or more buckets. Think of it as an SQL VIEW, but expressed as a JSON definition instead of a SQL string.

```typescript
await logic.defineView({
  name: 'invoicesWithCustomer',
  from: { i: 'invoices', c: 'customers' },
  join: { 'i.customerId': 'c.id' },
  where: { 'i.status': 'unpaid' },
  select: {
    invoiceId: 'i.id',
    customerName: 'c.name',
    total: 'i.total',
  },
  orderBy: [{ field: 'total', direction: 'desc' }],
  limit: 10,
  reactive: true,
});
```

The view pipeline processes data in this order:

```text
  from (sources)
    │
    ▼
  join (combine records)
    │
    ▼
  where (filter)
    │
    ▼
  groupBy (aggregate)
    │
    ▼
  select (project fields)
    │
    ▼
  orderBy (sort)
    │
    ▼
  limit (truncate)
    │
    ▼
  results
```

Views can reference other views using the `@` prefix (`from: { s: '@salesSummary' }`), enabling layered data transformations. Cyclic references are detected and rejected.

When `reactive: true`, the view re-materializes automatically whenever source data changes. You can subscribe to receive updated results:

```typescript
const unsub = logic.subscribeView('invoicesWithCustomer', (results) => {
  console.log('Updated:', results);
});
```

### Pillar 4: Integrity Constraints

A constraint is a declarative rule that must hold true for data mutations to succeed. Constraints are evaluated automatically — every write path goes through the same validation.

```typescript
await logic.defineConstraint({
  name: 'positivePrice',
  on: 'products',
  expr: { $gt: ['$price', 0] },
  message: 'Price must be positive',
});
```

There are two scopes:

| Scope | Validates | Use case |
|-------|-----------|----------|
| `record` (default) | A single record in isolation | Field-level rules: "price > 0", "email contains @" |
| `group` | All records sharing a `groupBy` key | Cross-record rules: "max 5 unpaid invoices per customer" |

When a constraint is violated, the system throws a `ConstraintViolationError` with the constraint name and message.

## The Logic Orchestrator

The `Logic` class ties everything together. It manages the lifecycle of all four subsystems and provides a unified API:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

// 1. Start store and logic
const store = await Store.start();
const logic = await Logic.start({ store });

// 2. Define computed fields, views, constraints
await logic.defineComputed(/* ... */);
await logic.defineView(/* ... */);
await logic.defineConstraint(/* ... */);

// 3. Use: query views, validate records
const results = logic.queryView('myView');
logic.validateRecord('myBucket', record, 'insert');

// 4. Wait for async work (important in tests)
await logic.settle();

// 5. Cleanup
await logic.destroy();
await store.stop();
```

The `Logic` instance is stateful — it holds all definitions, manages event subscriptions to the store, and coordinates recomputations. Always call `destroy()` when you're done.

## How It Relates to noex-store

noex-logic **depends on** noex-store. The store provides the data layer (buckets, schemas, CRUD, events). noex-logic adds the computation layer on top:

```text
┌──────────────────────────────┐
│  Application Code             │
│                               │
│  logic.queryView(...)         │
│  logic.validateRecord(...)    │
└──────────────┬───────────────┘
               │
┌──────────────▼───────────────┐
│  noex-logic                   │
│                               │
│  Expressions, Computed Fields │
│  Views, Constraints           │
└──────────────┬───────────────┘
               │ subscribes to events,
               │ reads/writes records
┌──────────────▼───────────────┐
│  noex-store                   │
│                               │
│  Buckets, Schemas, Indexes    │
│  CRUD, Events, Transactions   │
└──────────────────────────────┘
```

noex-logic does **not** replace noex-store. You still define buckets, insert records, and perform CRUD through the store. noex-logic adds the "smart" layer: automatic computations, declarative queries, and validation rules.

## Reactivity Model

When data in the store changes, noex-logic reacts:

```text
  store.bucket('orders').insert({ qty: 5, unitPrice: 100 })
                │
                ▼
  Store emits 'bucket.orders.inserted' event
                │
          ┌─────┴──────────────────────┐
          ▼                            ▼
  ComputedManager                ViewManager
  recomputes 'total'             re-materializes
  for the new record             reactive views
          │                            │
          ▼                            ▼
  store.update(id,               subscriber callbacks
  { total: 500 })                fire with new results
```

This happens automatically. You declare the computed fields and views, and the system keeps everything in sync. The `settle()` method lets you wait for all pending async work to complete — essential for tests.

## Exercise

Match each scenario to the noex-logic pillar that solves it:

1. "Display the top 10 customers by total purchases"
2. "Every order must have a positive quantity"
3. "Each line item's subtotal should always equal qty * price"
4. "No customer can owe more than $10,000 total"
5. "Show all products with their category names (from a different bucket)"

Pillar options: **Computed Field**, **Derived View**, **Record Constraint**, **Group Constraint**

<details>
<summary>Solution</summary>

1. **Derived View** — cross-bucket aggregation with groupBy, orderBy, and limit
2. **Record Constraint** — single-record validation: `{ $gt: ['$quantity', 0] }`
3. **Computed Field** — automatic calculation: `{ $multiply: ['$qty', '$price'] }`
4. **Group Constraint** — cross-record validation grouped by customerId
5. **Derived View** — join between products and categories buckets

</details>

## Summary

- **Expression Evaluator** is the shared engine — it evaluates JSON expression trees against a record context
- **Computed Fields** declare "what to calculate" — the system handles "when" (on insert/update) and "in what order" (topological sort)
- **Derived Views** declare "what to query" — joins, filters, groups, sorts, limits — all as JSON definitions
- **Integrity Constraints** declare "what must be true" — validated on every mutation, not just in specific code paths
- The **Logic** class orchestrates all four pillars, manages event subscriptions, and coordinates reactivity
- noex-logic builds **on top of** noex-store — the store handles data, logic handles computation
- `settle()` waits for all async recomputations — essential for reliable tests

## API Reference

- [Reference Index](../../reference/index.md) — overview of all reference documents

---

Next: [Your First Logic Instance](../02-getting-started/01-first-logic.md)
