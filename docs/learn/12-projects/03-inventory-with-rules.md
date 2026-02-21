# Project: Inventory with Rules

Build a warehouse inventory management system that tracks stock movements, computes current stock levels, enforces non-negative stock constraints, and integrates with noex-rules for automatic reorder alerts when stock drops below a threshold.

## What You'll Build

- **Buckets:** `products`, `warehouses`, `stock_movements`
- **Computed fields:** `movementValue` (qty * unitCost)
- **Views:** `currentStock`, `lowStockProducts`, `warehouseSummary`
- **Constraints:** `nonNegativeQty`, `validMovementType`
- **noex-rules integration:** automatic event when stock is low

## Data Model

```text
  warehouses              products               stock_movements
  ┌──────────────┐        ┌──────────────┐        ┌──────────────────┐
  │ id           │        │ id           │        │ id               │
  │ name         │        │ name         │        │ productId        │
  │ location     │        │ sku          │        │ warehouseId      │
  └──────────────┘        │ unitCost     │        │ type (in/out)    │
                          │ reorderPoint │        │ qty              │
                          └──────────────┘        │ unitCost         │
                                                  │ ── computed ──   │
                                                  │ movementValue    │
                                                  └──────────────────┘
```

## Step 1: Setup

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'inventory' });
  const logic = await Logic.start({ store });

  await store.defineBucket('warehouses', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      location: { type: 'string', required: true },
    },
  });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:           { type: 'string', required: true },
      name:         { type: 'string', required: true },
      sku:          { type: 'string', required: true },
      unitCost:     { type: 'number', required: true },
      reorderPoint: { type: 'number', required: true },
    },
  });

  await store.defineBucket('stock_movements', {
    key: 'id',
    schema: {
      id:          { type: 'string', required: true },
      productId:   { type: 'string', required: true },
      warehouseId: { type: 'string', required: true },
      type:        { type: 'string', required: true },
      qty:         { type: 'number', required: true },
      unitCost:    { type: 'number', required: true },
    },
  });
```

## Step 2: Computed Fields

```typescript
  // Movement value = qty * unitCost
  await logic.defineComputed('stock_movements', {
    movementValue: {
      depends: ['qty', 'unitCost'],
      expr: { $multiply: ['$qty', '$unitCost'] },
    },
  });
```

## Step 3: Constraints

```typescript
  // Quantity must be positive
  await logic.defineConstraint({
    name: 'nonNegativeQty',
    on: 'stock_movements',
    expr: { $gt: ['$qty', 0] },
    message: 'Movement quantity must be positive',
  });

  // Movement type must be 'in' or 'out'
  await logic.defineConstraint({
    name: 'validMovementType',
    on: 'stock_movements',
    expr: { $in: ['$type', ['in', 'out']] },
    message: 'Movement type must be "in" or "out"',
  });
```

## Step 4: Derived Views

### Current Stock per Product

Aggregate stock movements to compute the current stock level. Incoming movements add, outgoing subtract. We model this by using `$sum` on `qty` where `in` movements have positive qty and `out` movements have negative qty in a computed field:

```typescript
  // First, add a computed field for the signed quantity
  // We redefine computed fields (drop + define) to add signedQty
  await logic.dropComputed('stock_movements');
  await logic.defineComputed('stock_movements', {
    movementValue: {
      depends: ['qty', 'unitCost'],
      expr: { $multiply: ['$qty', '$unitCost'] },
    },
    signedQty: {
      depends: ['qty', 'type'],
      expr: {
        $cond: [
          { $eq: ['$type', 'in'] },
          '$qty',
          { $multiply: ['$qty', -1] },
        ],
      },
    },
  });
  await logic.settle();

  // Current stock per product (across all warehouses)
  await logic.defineView({
    name: 'currentStock',
    from: { m: 'stock_movements' },
    groupBy: 'm.productId',
    select: {
      productId:    'm.productId',
      currentStock: { $sum: 'm.signedQty' },
      totalValue:   { $sum: 'm.movementValue' },
    },
    reactive: true,
  });
```

### Warehouse Summary

Stock per warehouse:

```typescript
  await logic.defineView({
    name: 'warehouseSummary',
    from: { m: 'stock_movements' },
    groupBy: ['m.warehouseId', 'm.productId'],
    select: {
      warehouseId: 'm.warehouseId',
      productId:   'm.productId',
      stock:       { $sum: 'm.signedQty' },
    },
    reactive: true,
  });
```

### Low Stock Products

Join the current stock view with products to find items below reorder point:

```typescript
  await logic.defineView({
    name: 'lowStockProducts',
    from: { s: '@currentStock', p: 'products' },
    join: { 's.productId': 'p.id' },
    where: { 's.currentStock': { $lte: 10 } },
    select: {
      productId:    'p.id',
      name:         'p.name',
      sku:          'p.sku',
      currentStock: 's.currentStock',
      reorderPoint: 'p.reorderPoint',
    },
    reactive: true,
  });
```

Note: `lowStockProducts` uses `@currentStock` (a view-to-view reference), so it uses the `full` materialization strategy.

## Step 5: Seed Data and Test

```typescript
  const warehouses = store.bucket('warehouses');
  const products = store.bucket('products');
  const movements = store.bucket('stock_movements');

  // Warehouses
  await warehouses.insert({ id: 'w1', name: 'Main Warehouse', location: 'Prague' });
  await warehouses.insert({ id: 'w2', name: 'Secondary', location: 'Brno' });

  // Products
  await products.insert({ id: 'p1', name: 'Widget', sku: 'WDG-001', unitCost: 10, reorderPoint: 20 });
  await products.insert({ id: 'p2', name: 'Gadget', sku: 'GDG-001', unitCost: 25, reorderPoint: 15 });

  // Stock movements — initial stock
  const validateAndInsert = async (record: Record<string, unknown>) => {
    logic.validateRecord('stock_movements', record, 'insert');
    await movements.insert(record);
  };

  await validateAndInsert({ id: 'm1', productId: 'p1', warehouseId: 'w1', type: 'in', qty: 100, unitCost: 10 });
  await validateAndInsert({ id: 'm2', productId: 'p1', warehouseId: 'w2', type: 'in', qty: 50, unitCost: 10 });
  await validateAndInsert({ id: 'm3', productId: 'p2', warehouseId: 'w1', type: 'in', qty: 30, unitCost: 25 });
  await logic.settle();

  console.log('Current stock:', logic.queryView('currentStock'));
  // → [
  //     { productId: 'p1', currentStock: 150, totalValue: 1500 },
  //     { productId: 'p2', currentStock: 30, totalValue: 750 }
  //   ]

  console.log('Low stock:', logic.queryView('lowStockProducts'));
  // → [] (no products below threshold yet)
```

## Step 6: Stock Depletion and Alerts

```typescript
  // Sell most of the gadgets
  await validateAndInsert({ id: 'm4', productId: 'p2', warehouseId: 'w1', type: 'out', qty: 25, unitCost: 25 });
  await logic.settle();

  console.log('\nAfter selling 25 gadgets:');
  console.log('Current stock:', logic.queryView('currentStock'));
  // → p2 currentStock: 5

  console.log('Low stock:', logic.queryView('lowStockProducts'));
  // → [{ productId: 'p2', name: 'Gadget', sku: 'GDG-001', currentStock: 5, reorderPoint: 15 }]
```

## Step 7: noex-rules Integration

noex-rules can watch for low-stock conditions and trigger automatic actions. Here's the conceptual integration:

```typescript
  // Subscribe to low stock changes
  logic.subscribeView('lowStockProducts', (lowStockItems) => {
    for (const item of lowStockItems) {
      if ((item.currentStock as number) <= (item.reorderPoint as number)) {
        console.log(
          `[REORDER ALERT] ${item.name} (${item.sku}): ` +
          `stock=${item.currentStock}, reorderPoint=${item.reorderPoint}`
        );

        // In a real application, you'd emit a fact to noex-rules:
        // await rules.assertFact(`product:${item.productId}:lowStock`, {
        //   productId: item.productId,
        //   currentStock: item.currentStock,
        //   reorderPoint: item.reorderPoint,
        // });
        //
        // A rule would then trigger an action:
        // rules.defineRule({
        //   name: 'auto-reorder',
        //   when: { pattern: 'product:*:lowStock' },
        //   then: async (fact) => {
        //     // Create a purchase order, send email, etc.
        //   },
        // });
      }
    }
  });

  // Sell more gadgets — triggers alert
  await validateAndInsert({ id: 'm5', productId: 'p2', warehouseId: 'w1', type: 'out', qty: 3, unitCost: 25 });
  await logic.settle();
  // → [REORDER ALERT] Gadget (GDG-001): stock=2, reorderPoint=15

  // Constraint validation
  try {
    logic.validateRecord('stock_movements', {
      id: 'm-bad', productId: 'p1', warehouseId: 'w1', type: 'transfer', qty: 10, unitCost: 10,
    }, 'insert');
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      console.log(`\nRejected: ${err.message}`);
      // → Rejected: Movement type must be "in" or "out"
    }
  }

  await logic.destroy();
  await store.stop();
}

main();
```

## Architecture Summary

```text
  stock_movements
      │
      ├─► computed: movementValue, signedQty
      │
      ├─► view: currentStock (groupBy productId, $sum signedQty)
      │     │
      │     └─► view: lowStockProducts (join @currentStock + products)
      │           │
      │           └─► subscriber: reorder alert → noex-rules
      │
      └─► view: warehouseSummary (groupBy warehouseId + productId)

  Constraints:
    stock_movements ──► nonNegativeQty (record scope)
    stock_movements ──► validMovementType (record scope)
```

## View Strategies

| View | Sources | GroupBy | View ref | Strategy |
|------|---------|---------|----------|----------|
| `currentStock` | 1 | Yes | No | incremental-aggregate |
| `warehouseSummary` | 1 | Yes | No | incremental-aggregate |
| `lowStockProducts` | 2 | No | Yes (`@currentStock`) | full |

## Exercise

Extend the inventory system with:

1. A view `movementHistory` that joins `stock_movements` with `products` and `warehouses`, showing `productName`, `warehouseName`, `type`, `qty`, and `movementValue`
2. A constraint `maxSingleMovement` that limits individual movement quantity to 1000 units

<details>
<summary>Solution</summary>

```typescript
// 1. Movement history — three-way join
await logic.defineView({
  name: 'movementHistory',
  from: {
    m: 'stock_movements',
    p: 'products',
    w: 'warehouses',
  },
  join: {
    'm.productId': 'p.id',
    'm.warehouseId': 'w.id',
  },
  select: {
    id:            'm.id',
    productName:   'p.name',
    warehouseName: 'w.name',
    type:          'm.type',
    qty:           'm.qty',
    movementValue: 'm.movementValue',
  },
  orderBy: [{ field: 'id', direction: 'desc' }],
  reactive: true,
});

// 2. Max single movement quantity
await logic.defineConstraint({
  name: 'maxSingleMovement',
  on: 'stock_movements',
  expr: { $lte: ['$qty', 1000] },
  message: 'Single movement cannot exceed 1000 units',
});
```

**Key points:**

- Three-way join uses two entries in the `join` object
- Strategy for `movementHistory`: `incremental-join` (multiple sources, no groupBy, no view refs)
- The constraint uses `$lte` to cap at 1000 units
- Both record constraints (`nonNegativeQty`, `validMovementType`, `maxSingleMovement`) are checked in a single `validateRecord()` call

</details>

## Summary

- **Computed fields** derive per-record values (movement value, signed quantity)
- **Aggregate views** compute running totals by grouping movements (`currentStock`, `warehouseSummary`)
- **View-to-view references** enable layered views (`lowStockProducts` reads from `@currentStock`)
- **Constraints** enforce data integrity at the record level (valid types, positive quantities)
- **Reactive subscriptions** bridge noex-logic to noex-rules — subscribe to a view, emit facts when conditions are met
- The **signedQty** pattern (positive for `in`, negative for `out`) lets `$sum` compute net stock

---

Back to [Learning Path](../index.md)
