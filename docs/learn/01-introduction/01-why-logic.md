# Why noex-logic?

Every business application needs computed values, cross-collection queries, and validation rules. Most start by hand-coding these as plain functions — and that works, until it doesn't. When formulas are scattered across the codebase, views are assembled ad-hoc, and validation is duplicated in every write path, the application becomes fragile and inconsistent.

A declarative logic layer lets you express *what* to compute, *what* to query, and *what* to validate — as JSON expression trees. The system handles the *how*: evaluation, recomputation, materialization, and enforcement.

## What You'll Learn

- Why hand-coded computed values break down as applications grow
- How ad-hoc cross-bucket queries lead to inconsistency and boilerplate
- Why scattered validation causes silent data corruption
- What `@hamicek/noex-logic` offers instead
- How noex-logic compares to manual business logic

## The Problems

### Computed Values Are Scattered

Consider an invoicing system where each line item has a total:

```typescript
// In the order creation handler
function createLineItem(qty: number, unitPrice: number) {
  const total = qty * unitPrice;
  return { qty, unitPrice, total };
}

// In the import module, months later…
function importLineItems(data: unknown[]) {
  for (const entry of data) {
    const item = entry as any;
    // Oops: forgot to compute total
    items.set(item.id, item);
  }
}

// In the update handler…
function updateQuantity(id: string, newQty: number) {
  const item = items.get(id)!;
  item.qty = newQty;
  // Oops: forgot to recompute total
}
```

The formula `total = qty * unitPrice` is implicit in the creation function but absent everywhere else. Every write path must remember to recompute — or, more likely, forgets.

### Cross-Bucket Queries Are Ad-Hoc

Now the dashboard needs "invoices with customer names." The data lives in two buckets — `invoices` and `customers` — so you write a join by hand:

```typescript
async function getInvoicesWithCustomers() {
  const invoices = await invoiceBucket.all();
  const customers = await customerBucket.all();

  const customerMap = new Map(customers.map((c) => [c.id, c]));

  return invoices.map((inv) => ({
    invoiceId: inv.id,
    customerName: customerMap.get(inv.customerId)?.name ?? 'Unknown',
    total: inv.total,
    status: inv.status,
  }));
}
```

This works, but:
- The join logic is hand-coded and not reusable
- There's no way to subscribe to changes — you must poll
- If you need a different view (e.g., "unpaid invoices by customer"), you write another function
- Filtering, sorting, and grouping add more boilerplate each time

### Validation Is Duplicated or Missing

The system requires that no customer has more than 5 unpaid invoices. This rule lives in the controller:

```typescript
async function createInvoice(customerId: string) {
  const unpaid = await invoiceBucket.where({
    customerId,
    status: 'unpaid',
  });

  if (unpaid.length >= 5) {
    throw new Error('Customer has too many unpaid invoices');
  }

  // Create the invoice…
}
```

But the bulk import endpoint doesn't know about this rule. Neither does the admin tool. The constraint is implicit — documented nowhere, enforced only in one code path.

### The Consequences

| Problem | Effect |
|---------|--------|
| Scattered formulas | Computed values go stale when write paths skip recomputation |
| Ad-hoc queries | Each view is a one-off function — no reuse, no reactivity |
| Duplicated validation | Some write paths enforce rules, others don't — inconsistent data |
| No reactivity | Changes don't propagate — UIs poll or go stale |
| Tight coupling | Business logic is mixed with application code — hard to test |

## The Solution: Declarative JSON Expressions

`@hamicek/noex-logic` replaces scattered formulas, ad-hoc queries, and duplicated validation with a declarative system where everything is expressed as JSON expression trees.

```text
┌──────────────────────────────────────────────────────────────┐
│                         LOGIC LAYER                           │
│                                                               │
│   ┌────────────────────────────────────────────────────────┐ │
│   │              Expression Evaluator                       │ │
│   │   { $multiply: ['$qty', '$unitPrice'] }                 │ │
│   │   { $gt: ['$age', 18] }                                 │ │
│   │   { $concat: ['$firstName', ' ', '$lastName'] }         │ │
│   └────────────────────────────────────────────────────────┘ │
│          │                │                │                  │
│          ▼                ▼                ▼                  │
│   ┌────────────┐  ┌─────────────┐  ┌──────────────┐         │
│   │  Computed   │  │   Derived   │  │  Integrity   │         │
│   │  Fields     │  │   Views     │  │  Constraints │         │
│   │            │  │             │  │              │         │
│   │  auto-     │  │  cross-     │  │  declarative │         │
│   │  recompute │  │  bucket     │  │  validation  │         │
│   │  on change │  │  queries    │  │  on mutate   │         │
│   └────────────┘  └─────────────┘  └──────────────┘         │
│          │                │                │                  │
│          └────────────────┼────────────────┘                  │
│                           ▼                                   │
│                    ┌─────────────┐                            │
│                    │  noex-store │                            │
│                    │  (buckets)  │                            │
│                    └─────────────┘                            │
└──────────────────────────────────────────────────────────────┘
```

Here's the invoicing system rewritten with noex-logic:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

const store = await Store.start();
const logic = await Logic.start({ store });

// Define buckets
await store.defineBucket('customers', {
  key: 'id',
  schema: {
    id:   { type: 'string', required: true },
    name: { type: 'string', required: true },
  },
});

await store.defineBucket('invoices', {
  key: 'id',
  schema: {
    id:         { type: 'string', required: true },
    customerId: { type: 'string', required: true },
    qty:        { type: 'number', required: true },
    unitPrice:  { type: 'number', required: true },
    status:     { type: 'string', default: 'unpaid' },
  },
});

// 1. Computed field — total is always qty * unitPrice
await logic.defineComputed('invoices', {
  total: {
    depends: ['qty', 'unitPrice'],
    expr: { $multiply: ['$qty', '$unitPrice'] },
  },
});

// 2. Derived view — invoices with customer names
await logic.defineView({
  name: 'invoicesWithCustomer',
  from: { i: 'invoices', c: 'customers' },
  join: { 'i.customerId': 'c.id' },
  select: {
    invoiceId: 'i.id',
    customerName: 'c.name',
    total: 'i.total',
    status: 'i.status',
  },
  reactive: true,
});

// 3. Constraint — max 5 unpaid invoices per customer
await logic.defineConstraint({
  name: 'maxUnpaidPerCustomer',
  on: 'invoices',
  expr: { $lte: [{ $count: '*' }, 5] },
  message: 'Customer cannot have more than 5 unpaid invoices',
  scope: 'group',
  groupBy: 'customerId',
  operations: ['insert'],
});

// Insert data — total is computed automatically
await store.bucket('customers').insert({ id: 'c1', name: 'Acme Corp' });
await store.bucket('invoices').insert({
  id: 'inv1',
  customerId: 'c1',
  qty: 10,
  unitPrice: 100,
});

await logic.settle();

// Query the view — no hand-coded joins
const results = logic.queryView('invoicesWithCustomer');
console.log(results);
// [{ invoiceId: 'inv1', customerName: 'Acme Corp', total: 1000, status: 'unpaid' }]

await logic.destroy();
await store.stop();
```

Every formula, every view, and every constraint is **declared once** — as a JSON expression tree. The system handles recomputation, materialization, and enforcement. No write path can bypass it.

## Manual Code vs noex-logic

| Dimension | Manual code | `@hamicek/noex-logic` |
|-----------|-------------|----------------------|
| **Computed values** | Hand-coded in each write path | Declared once, auto-recomputed on change |
| **Cross-bucket queries** | One-off functions with manual joins | Declarative views with join, filter, group, sort |
| **Validation** | Scattered `if` checks in controllers | Constraints evaluated on every mutation |
| **Reactivity** | Polling or manual refresh | Subscribe to views — callbacks fire on change |
| **Consistency** | Depends on developer discipline | Guaranteed by the system |
| **Testability** | Logic mixed with application code | Expressions are pure data — easy to test in isolation |
| **Reuse** | Copy-paste formulas between handlers | Define once, use everywhere |

## Inspiration

noex-logic draws from several proven approaches:

- **PC Fand** (Czech database system) — computed fields as declarative formulas attached to records
- **Datalog / SQL Views** — derived views as declarative queries over multiple tables
- **MongoDB Aggregation Pipeline** — expression operators as JSON objects (`$add`, `$multiply`, `$cond`)
- **Reactive systems** — automatic re-evaluation when source data changes

The key insight: business logic is **data**, not code. When formulas, queries, and constraints are represented as JSON trees, they can be validated, stored, transmitted, and evaluated uniformly.

## Exercise

Below is manual business logic for a product catalog. Identify all the problems and describe how you would solve each one using noex-logic concepts (plain text, not code).

```typescript
const products = new Map<string, {
  id: string;
  name: string;
  costPrice: number;
  marginPercent: number;
  sellingPrice: number;
}>();

function addProduct(id: string, name: string, costPrice: number, marginPercent: number) {
  const sellingPrice = costPrice * (1 + marginPercent / 100);
  products.set(id, { id, name, costPrice, marginPercent, sellingPrice });
}

function updateCost(id: string, newCost: number) {
  const p = products.get(id)!;
  p.costPrice = newCost;
  // Forgot to recompute sellingPrice!
}

function getExpensiveProducts(minPrice: number) {
  const result = [];
  for (const p of products.values()) {
    if (p.sellingPrice > minPrice) {
      result.push(p);
    }
  }
  return result;
}
```

<details>
<summary>Solution</summary>

**Problem 1: `sellingPrice` goes stale when `costPrice` is updated**
- Solution: Define `sellingPrice` as a computed field with `depends: ['costPrice', 'marginPercent']` and `expr: { $multiply: ['$costPrice', { $add: [1, { $divide: ['$marginPercent', 100] }] }] }`. The system recomputes it automatically whenever either dependency changes.

**Problem 2: Formula is implicit — only in `addProduct`**
- Solution: With a computed field definition, the formula is declared once and applied to every insert and update. No write path can bypass it.

**Problem 3: `getExpensiveProducts` is a one-off function — no reactivity**
- Solution: Define a derived view with `where` filter: `{ 'p.sellingPrice': { $gt: [minPrice] } }`. Mark it `reactive: true` and subscribe — the callback fires whenever matching products change.

**Problem 4: No validation — `costPrice` could be negative, `marginPercent` could be 1000%**
- Solution: Define constraints: `{ name: 'positiveCost', on: 'products', expr: { $gt: ['$costPrice', 0] }, message: 'Cost must be positive' }` and a similar one for marginPercent range.

**Problem 5: Direct mutation — `p.costPrice = newCost` bypasses any checks**
- Solution: Use `store.bucket('products').update(id, { costPrice: newCost })`. The store validates the mutation, noex-logic recomputes `sellingPrice`, and constraints are checked — all automatically.

</details>

## Summary

- Hand-coded business logic (computed values, queries, validation) breaks down as applications grow — formulas go stale, views are ad-hoc, and validation is inconsistent
- `@hamicek/noex-logic` provides a declarative alternative: **computed fields** for automatic value calculation, **derived views** for cross-bucket queries, and **integrity constraints** for validation
- Everything is expressed as JSON expression trees — no `eval`, no string parsing, just structured data
- The system handles recomputation, materialization, reactivity, and enforcement
- Business logic becomes data: storable, transmittable, validatable, and testable in isolation

## API Reference

- [Reference Index](../../reference/index.md) — overview of all reference documents

---

Next: [Key Concepts](./02-key-concepts.md)
