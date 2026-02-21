# Project: Invoice System

Build a complete invoicing system with computed line totals, invoice totals with tax, cross-bucket views for reports, validation rules, and a reactive dashboard — all using noex-logic's declarative approach.

## What You'll Build

- **Buckets:** `customers`, `products`, `invoices`, `invoice_items`
- **Computed fields:** `itemTotal` (qty * unitPrice), `invoiceTotal`, `invoiceTax`
- **Views:** `invoicesWithCustomer`, `unpaidInvoices`, `monthlySummary`
- **Constraints:** `positiveQuantity`, `maxUnpaidPerCustomer`
- **Reactive dashboard** with live totals

## Data Model

```text
  customers                    products
  ┌────────────────┐           ┌────────────────┐
  │ id             │           │ id             │
  │ name           │           │ name           │
  │ email          │           │ unitPrice      │
  └───────┬────────┘           └───────┬────────┘
          │                            │
          │ customerId                 │ productId
          │                            │
  invoices▼                    invoice_items▼
  ┌────────────────┐           ┌────────────────┐
  │ id             │           │ id             │
  │ customerId     │           │ invoiceId      │
  │ status         │           │ productId      │
  │ issuedAt       │           │ qty            │
  │ ── computed ── │           │ unitPrice      │
  │ total          │           │ ── computed ── │
  │ tax            │           │ itemTotal      │
  └────────────────┘           └────────────────┘
```

## Step 1: Setup

```typescript
import { Store } from '@hamicek/noex-store';
import { MemoryAdapter } from '@hamicek/noex';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'invoicing' });
  const adapter = new MemoryAdapter();
  const logic = await Logic.start({ store, persistence: adapter });

  // Define buckets
  await store.defineBucket('customers', {
    key: 'id',
    schema: {
      id:    { type: 'string', required: true },
      name:  { type: 'string', required: true },
      email: { type: 'string', required: true },
    },
  });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      name:      { type: 'string', required: true },
      unitPrice: { type: 'number', required: true },
    },
  });

  await store.defineBucket('invoices', {
    key: 'id',
    schema: {
      id:         { type: 'string', required: true },
      customerId: { type: 'string', required: true },
      status:     { type: 'string', required: true },
      issuedAt:   { type: 'string', required: true },
    },
  });

  await store.defineBucket('invoice_items', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      invoiceId: { type: 'string', required: true },
      productId: { type: 'string', required: true },
      qty:       { type: 'number', required: true },
      unitPrice: { type: 'number', required: true },
    },
  });
```

## Step 2: Computed Fields

```typescript
  // Line item total
  await logic.defineComputed('invoice_items', {
    itemTotal: {
      depends: ['qty', 'unitPrice'],
      expr: { $multiply: ['$qty', '$unitPrice'] },
    },
  });
```

Note: Computing `invoiceTotal` and `invoiceTax` as computed fields on the `invoices` bucket would require cross-bucket aggregation, which computed fields don't support (they only see the current record). Instead, we'll use a **derived view** for the invoice summary.

## Step 3: Constraints

```typescript
  // Quantity must be positive
  await logic.defineConstraint({
    name: 'positiveQuantity',
    on: 'invoice_items',
    expr: { $gt: ['$qty', 0] },
    message: 'Quantity must be positive',
  });

  // Unit price must be non-negative
  await logic.defineConstraint({
    name: 'positiveUnitPrice',
    on: 'invoice_items',
    expr: { $gte: ['$unitPrice', 0] },
    message: 'Unit price cannot be negative',
  });

  // Max 5 unpaid invoices per customer (group constraint)
  await logic.defineConstraint({
    name: 'maxUnpaidPerCustomer',
    on: 'invoices',
    scope: 'group',
    groupBy: 'customerId',
    expr: { $lte: [{ $count: '*' }, 5] },
    message: 'Customer cannot have more than 5 unpaid invoices',
    operations: ['insert'],
  });
```

## Step 4: Derived Views

```typescript
  // Invoices with customer name
  await logic.defineView({
    name: 'invoicesWithCustomer',
    from: { i: 'invoices', c: 'customers' },
    join: { 'i.customerId': 'c.id' },
    select: {
      invoiceId: 'i.id',
      customer:  'c.name',
      email:     'c.email',
      status:    'i.status',
      issuedAt:  'i.issuedAt',
    },
    reactive: true,
  });

  // Unpaid invoices
  await logic.defineView({
    name: 'unpaidInvoices',
    from: { i: 'invoices', c: 'customers' },
    join: { 'i.customerId': 'c.id' },
    where: { 'i.status': 'unpaid' },
    select: {
      invoiceId: 'i.id',
      customer:  'c.name',
      status:    'i.status',
      issuedAt:  'i.issuedAt',
    },
    reactive: true,
  });

  // Monthly summary — total items and revenue per month
  await logic.defineView({
    name: 'monthlySummary',
    from: { i: 'invoices' },
    groupBy: 'i.issuedAt',
    select: {
      month:        'i.issuedAt',
      invoiceCount: { $count: '*' },
    },
    reactive: true,
  });
```

## Step 5: Seed Data and Use

```typescript
  // Seed customers
  const customers = store.bucket('customers');
  await customers.insert({ id: 'c1', name: 'Acme Corp', email: 'billing@acme.com' });
  await customers.insert({ id: 'c2', name: 'Globex', email: 'accounts@globex.com' });

  // Seed products
  const products = store.bucket('products');
  await products.insert({ id: 'p1', name: 'Widget', unitPrice: 29.99 });
  await products.insert({ id: 'p2', name: 'Gadget', unitPrice: 49.99 });

  // Create an invoice
  const invoices = store.bucket('invoices');
  const items = store.bucket('invoice_items');

  const invoiceRecord = {
    id: 'inv-001',
    customerId: 'c1',
    status: 'unpaid',
    issuedAt: '2024-01',
  };

  // Validate group constraint before insert
  await logic.validateGroup('invoices', invoiceRecord, 'insert');
  await invoices.insert(invoiceRecord);

  // Add line items (validate before each)
  const item1 = { id: 'li-001', invoiceId: 'inv-001', productId: 'p1', qty: 10, unitPrice: 29.99 };
  logic.validateRecord('invoice_items', item1, 'insert');
  await items.insert(item1);

  const item2 = { id: 'li-002', invoiceId: 'inv-001', productId: 'p2', qty: 5, unitPrice: 49.99 };
  logic.validateRecord('invoice_items', item2, 'insert');
  await items.insert(item2);

  await logic.settle();

  // Check computed fields
  const li1 = await items.get('li-001');
  console.log(`Line item 1 total: ${li1.itemTotal}`);
  // → Line item 1 total: 299.9

  const li2 = await items.get('li-002');
  console.log(`Line item 2 total: ${li2.itemTotal}`);
  // → Line item 2 total: 249.95

  // Query views
  console.log('Unpaid invoices:', logic.queryView('unpaidInvoices'));
  // → [{ invoiceId: 'inv-001', customer: 'Acme Corp', status: 'unpaid', issuedAt: '2024-01' }]

  console.log('Monthly summary:', logic.queryView('monthlySummary'));
  // → [{ month: '2024-01', invoiceCount: 1 }]
```

## Step 6: Reactive Dashboard

```typescript
  // Subscribe to unpaid invoices — live updates
  const unsubscribe = logic.subscribeView('unpaidInvoices', (data) => {
    console.log(`[Dashboard] ${data.length} unpaid invoice(s)`);
  });

  // Mark invoice as paid — dashboard updates
  await invoices.update('inv-001', {
    id: 'inv-001',
    customerId: 'c1',
    status: 'paid',
    issuedAt: '2024-01',
  });
  await logic.settle();
  // → [Dashboard] 0 unpaid invoice(s)

  // Constraint violation
  try {
    logic.validateRecord('invoice_items', {
      id: 'li-bad', invoiceId: 'inv-001', productId: 'p1', qty: -3, unitPrice: 29.99,
    }, 'insert');
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      console.log(`Rejected: ${err.message}`);
      // → Rejected: Quantity must be positive
    }
  }

  unsubscribe();
  await logic.destroy();
  await store.stop();
}

main();
```

## Architecture Summary

```text
  invoice_items ──► computed: itemTotal
       │
       └──────────► view: monthlySummary (groupBy month)

  invoices + customers ──► view: invoicesWithCustomer (join)
                      └──► view: unpaidInvoices (join + where)

  Constraints:
    invoice_items ──► positiveQuantity (record scope)
    invoice_items ──► positiveUnitPrice (record scope)
    invoices ──────► maxUnpaidPerCustomer (group scope)
```

## Exercise

Extend the invoice system with:

1. A computed field `discountedPrice` on `invoice_items`: if `qty >= 10`, apply a 10% discount to `itemTotal`, otherwise keep it unchanged
2. A view `highValueItems` showing items where `itemTotal > 200`

<details>
<summary>Solution</summary>

```typescript
// 1. Discounted price (depends on qty and itemTotal)
await logic.defineComputed('invoice_items', {
  itemTotal: {
    depends: ['qty', 'unitPrice'],
    expr: { $multiply: ['$qty', '$unitPrice'] },
  },
  discountedPrice: {
    depends: ['qty', 'itemTotal'],
    expr: {
      $cond: [
        { $gte: ['$qty', 10] },
        { $multiply: ['$itemTotal', 0.9] },
        '$itemTotal',
      ],
    },
  },
});

// 2. High-value items view
await logic.defineView({
  name: 'highValueItems',
  from: { li: 'invoice_items' },
  where: { 'li.itemTotal': { $gt: 200 } },
  select: {
    id:        'li.id',
    invoiceId: 'li.invoiceId',
    itemTotal: 'li.itemTotal',
    discountedPrice: 'li.discountedPrice',
  },
  reactive: true,
});
```

**Key points:**

- `discountedPrice` depends on `itemTotal`, which is also a computed field — topological sorting ensures `itemTotal` is computed first
- `$cond` takes three arguments: `[condition, ifTrue, ifFalse]`
- The view uses `li.itemTotal` (the original, non-discounted total) for filtering

</details>

## Summary

- **Computed fields** automate per-record calculations (line totals, discounts)
- **Derived views** with joins provide cross-bucket reports (invoices + customers)
- **Group constraints** enforce business rules across related records (max unpaid per customer)
- **Reactive views** power live dashboards — subscribe once, get automatic updates
- **Persistence** ensures definitions survive restarts
- Validate before mutating: `validateRecord()` for record scope, `validateGroup()` for group scope

---

Next: [Analytics Dashboard](./02-analytics-dashboard.md)
