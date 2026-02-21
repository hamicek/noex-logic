# Restore on Start

When `Logic.start()` is called with a persistence adapter, it automatically loads all previously saved definitions. This means your computed fields, views, and constraints come back without any manual re-definition. The restore order is carefully chosen to keep the system consistent.

## What You'll Learn

- The restore order and why it matters
- How `Logic.start()` replays saved definitions
- What happens when a definition fails to load
- How to simulate a restart in tests

## Restore Order

When `Logic.start()` finds an adapter with existing keys, it restores definitions in this order:

```text
  Logic.start({ store, persistence: adapter })
      │
      ├─ 1. Load constraints       ← validation active immediately
      │     adapter.listKeys('logic:constraint:')
      │     for each: define(constraint)
      │
      ├─ 2. Load computed fields    ← recompute existing records
      │     adapter.listKeys('logic:computed:')
      │     for each: define(config)
      │
      └─ 3. Load views              ← may reference computed values
            adapter.listKeys('logic:view:')
            for each: define(definition)
```

This order is intentional:

| Step | Type | Why first/last |
|------|------|----------------|
| 1 | Constraints | Validation must be active before computed fields trigger mutations (updates). If a computed recomputation produces an invalid value, the constraint catches it. |
| 2 | Computed fields | Computed fields recompute existing records on define. This must happen before views materialize, so views see the computed values. |
| 3 | Views | Views may reference computed field values in their `select` or `where`. They also may reference other views (`@viewName`), so they're loaded last. |

## What Restore Looks Like

From the caller's perspective, `Logic.start()` returns a fully initialized instance:

```typescript
import { Store } from '@hamicek/noex-store';
import { MemoryAdapter } from '@hamicek/noex';
import { Logic } from '@hamicek/noex-logic';

// --- First run: define everything ---

const store = await Store.start({ name: 'my-app' });
const adapter = new MemoryAdapter();
const logic = await Logic.start({ store, persistence: adapter });

await store.defineBucket('products', {
  key: 'id',
  schema: {
    id:    { type: 'string', required: true },
    name:  { type: 'string', required: true },
    price: { type: 'number', required: true },
    cost:  { type: 'number', required: true },
  },
});

await logic.defineComputed('products', {
  margin: {
    depends: ['price', 'cost'],
    expr: { $subtract: ['$price', '$cost'] },
  },
});

await logic.defineConstraint({
  name: 'positive_price',
  on: 'products',
  expr: { $gt: ['$price', 0] },
  message: 'Price must be positive',
});

await logic.destroy();

// --- Second run: everything restores automatically ---

const logic2 = await Logic.start({ store, persistence: adapter });

// Constraint is already active
logic2.validateRecord('products', { id: '1', name: 'X', price: 10, cost: 5 }, 'insert');
// ✓ passes — constraint restored

// Computed field is already defined
const computed = logic2.getComputed('products');
console.log(computed?.fields.margin.expr);
// { $subtract: ['$price', '$cost'] }

// Insert a record — margin is automatically computed
await store.bucket('products').insert({ id: '1', name: 'Widget', price: 100, cost: 60 });
await logic2.settle();

const product = await store.bucket('products').get('1');
console.log(product.margin); // 40

await logic2.destroy();
await store.stop();
```

## Error Handling During Restore

If a definition fails to load (e.g., a referenced bucket no longer exists, or a view references a deleted view), the error propagates from `Logic.start()`:

```typescript
try {
  const logic = await Logic.start({ store, persistence: adapter });
} catch (err) {
  console.error('Failed to restore logic definitions:', err);
  // Decide: fix the data, clear the adapter, or start without persistence
}
```

Common failure scenarios:

| Scenario | Error | Resolution |
|----------|-------|------------|
| View references a bucket that no longer exists | View materializes with empty results | Usually harmless — define the bucket before `Logic.start()` |
| View references another view that was dropped | `ViewError: Referenced view "X" not found` | Delete the stale view key from the adapter |
| Computed field on a missing bucket | Computed field subscribes to events (no error) | Harmless — recomputation triggers when the bucket is created |

To clear all logic definitions from the adapter:

```typescript
const keys = await adapter.listKeys('logic:');
for (const key of keys) {
  await adapter.delete(key);
}
```

## Testing Restart Recovery

A common test pattern simulates a restart by destroying and re-creating the Logic instance with the same adapter:

```typescript
import { Store } from '@hamicek/noex-store';
import { MemoryAdapter } from '@hamicek/noex';
import { Logic } from '@hamicek/noex-logic';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

describe('persistence restore', () => {
  let store: Store;
  let adapter: MemoryAdapter;

  beforeEach(async () => {
    store = await Store.start({ name: 'persistence-test' });
    adapter = new MemoryAdapter();

    await store.defineBucket('items', {
      key: 'id',
      schema: {
        id:        { type: 'string', required: true },
        qty:       { type: 'number', required: true },
        unitPrice: { type: 'number', required: true },
      },
    });
  });

  afterEach(async () => {
    await store.stop();
  });

  it('restores computed fields after restart', async () => {
    // First run
    const logic1 = await Logic.start({ store, persistence: adapter });

    await logic1.defineComputed('items', {
      totalPrice: {
        depends: ['qty', 'unitPrice'],
        expr: { $multiply: ['$qty', '$unitPrice'] },
      },
    });

    await store.bucket('items').insert({ id: '1', qty: 3, unitPrice: 10 });
    await logic1.settle();

    const item1 = await store.bucket('items').get('1');
    expect(item1.totalPrice).toBe(30);

    await logic1.destroy();

    // Second run — no defineComputed() needed!
    const logic2 = await Logic.start({ store, persistence: adapter });

    // Existing record still has its computed value
    const item2 = await store.bucket('items').get('1');
    expect(item2.totalPrice).toBe(30);

    // New inserts also get computed values
    await store.bucket('items').insert({ id: '2', qty: 5, unitPrice: 20 });
    await logic2.settle();

    const item3 = await store.bucket('items').get('2');
    expect(item3.totalPrice).toBe(100);

    await logic2.destroy();
  });

  it('restores constraints after restart', async () => {
    const logic1 = await Logic.start({ store, persistence: adapter });

    await logic1.defineConstraint({
      name: 'positive_qty',
      on: 'items',
      expr: { $gt: ['$qty', 0] },
      message: 'Quantity must be positive',
    });

    await logic1.destroy();

    // Second run
    const logic2 = await Logic.start({ store, persistence: adapter });

    // Constraint is active
    expect(() =>
      logic2.validateRecord('items', { id: '1', qty: -1, unitPrice: 10 }, 'insert'),
    ).toThrow('Quantity must be positive');

    await logic2.destroy();
  });
});
```

## Exercise

Write a test that:

1. Creates a Logic instance with a `MemoryAdapter`
2. Defines a reactive view `expensiveItems` (items where `unitPrice > 50`)
3. Inserts two items (one expensive, one cheap)
4. Destroys the logic instance
5. Creates a new Logic instance with the same adapter
6. Verifies the view is restored and queryable
7. Inserts another expensive item and verifies it appears in the view

<details>
<summary>Solution</summary>

```typescript
it('restores reactive views after restart', async () => {
  // First run
  const logic1 = await Logic.start({ store, persistence: adapter });

  await logic1.defineView({
    name: 'expensiveItems',
    from: { i: 'items' },
    where: { 'i.unitPrice': { $gt: 50 } },
    select: { id: 'i.id', unitPrice: 'i.unitPrice' },
    reactive: true,
  });

  await store.bucket('items').insert({ id: '1', qty: 1, unitPrice: 100 });
  await store.bucket('items').insert({ id: '2', qty: 1, unitPrice: 25 });
  await logic1.settle();

  expect(logic1.queryView('expensiveItems')).toEqual([
    { id: '1', unitPrice: 100 },
  ]);

  await logic1.destroy();

  // Second run
  const logic2 = await Logic.start({ store, persistence: adapter });
  await logic2.settle();

  // View is restored with existing data
  expect(logic2.queryView('expensiveItems')).toEqual([
    { id: '1', unitPrice: 100 },
  ]);

  // New data also works
  await store.bucket('items').insert({ id: '3', qty: 2, unitPrice: 75 });
  await logic2.settle();

  expect(logic2.queryView('expensiveItems')).toEqual([
    { id: '1', unitPrice: 100 },
    { id: '3', unitPrice: 75 },
  ]);

  await logic2.destroy();
});
```

**Key points:**

- The same `adapter` instance is reused across both Logic instances
- After the second `Logic.start()`, the view definition is loaded from the adapter
- The view re-materializes from current store data on startup
- Reactive subscriptions are re-established automatically
- New inserts work exactly as if the view had never been destroyed

</details>

## Summary

- `Logic.start()` automatically restores definitions if a persistence adapter is provided
- Restore order: **constraints** (step 1) -> **computed fields** (step 2) -> **views** (step 3)
- Constraints load first so validation is active before computed recomputations
- Views load last because they may depend on computed values or other views
- Errors during restore propagate from `Logic.start()` — handle them in a try/catch
- Test restart recovery by destroying and re-creating Logic with the same adapter

## API Reference

- [Logic](../../reference/logic.md) — `Logic.start()`, `Logic.destroy()`
- [Persistence types](../../reference/persistence.md) — `StorageAdapter`

---

Next: [Data Flow](../11-architecture/01-data-flow.md)
