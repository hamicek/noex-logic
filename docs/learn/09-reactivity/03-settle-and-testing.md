# Settle and Testing

Reactive views update asynchronously — a store mutation triggers events, which trigger view refreshes, which trigger subscriber callbacks. But in tests, you need deterministic results: mutate data, then assert the view reflects the change. That's where `settle()` comes in.

## What You'll Learn

- What `logic.settle()` does and why it matters
- The mutation → settle → assert pattern
- How `settle()` relates to `store.settle()`
- Writing reliable tests for computed fields and reactive views
- Common testing pitfalls and how to avoid them

## What settle() Does

`logic.settle()` waits for **all** pending asynchronous work to complete:

1. **Store events** — all queued events are processed
2. **Computed field recomputations** — all pending computed field updates finish
3. **View refreshes** — all in-flight view re-materializations complete

```text
  store.insert()
       │
       ▼
  ┌──────────────┐
  │ Store event   │  (async)
  └──────────────┘
       │
       ├──────────────────────┐
       ▼                      ▼
  ┌──────────────┐    ┌──────────────┐
  │ Computed      │    │ View         │
  │ recomputation │    │ refresh      │   (more async work)
  └──────────────┘    └──────────────┘
       │                      │
       ▼                      ▼
  ┌──────────────────────────────────┐
  │  logic.settle()                   │
  │  Waits until ALL of the above    │
  │  is done.                        │
  └──────────────────────────────────┘
       │
       ▼
  Safe to assert ✓
```

### settle() Internals

Under the hood, `settle()` loops until all work is done:

1. Waits for `store.settle()` (all store events processed)
2. Waits for all in-flight computed recomputations
3. Waits for `store.settle()` again (recomputations may trigger more events)
4. Waits for all in-flight view refreshes
5. Repeats if new work appeared during the wait

This ensures a **quiescent state** — no pending work of any kind.

## The Mutation → Settle → Assert Pattern

This is the fundamental pattern for testing reactive behavior:

```typescript
// 1. Mutate
await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

// 2. Settle
await logic.settle();

// 3. Assert
const results = logic.queryView('paidOrders');
expect(results).toEqual([{ id: '1', total: 100 }]);
```

**Always** call `settle()` between a mutation and an assertion. Without it, the view may not have refreshed yet.

## settle() vs. store.settle()

| Method | Waits for |
|--------|-----------|
| `store.settle()` | Store event queue only |
| `logic.settle()` | Store events + computed recomputations + view refreshes |

If you only use `store.settle()`, computed fields and views may still be mid-update. Always use `logic.settle()` when working with the Logic layer.

## Testing Computed Fields

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

describe('computed fields', () => {
  let store: Store;
  let logic: Logic;

  beforeEach(async () => {
    store = await Store.start({ name: 'test-computed' });
    logic = await Logic.start({ store });

    await store.defineBucket('items', {
      key: 'id',
      schema: {
        id:        { type: 'string', required: true },
        qty:       { type: 'number', required: true },
        unitPrice: { type: 'number', required: true },
      },
    });

    await logic.defineComputed('items', {
      totalPrice: {
        depends: ['qty', 'unitPrice'],
        expr: { $multiply: ['$qty', '$unitPrice'] },
      },
    });
  });

  afterEach(async () => {
    await logic.destroy();
    await store.stop();
  });

  it('computes totalPrice on insert', async () => {
    await store.bucket('items').insert({ id: '1', qty: 3, unitPrice: 10 });
    await logic.settle();  // ← essential!

    const item = await store.bucket('items').get('1');
    expect(item.totalPrice).toBe(30);
  });

  it('recomputes totalPrice on update', async () => {
    await store.bucket('items').insert({ id: '1', qty: 3, unitPrice: 10 });
    await logic.settle();

    await store.bucket('items').update('1', { id: '1', qty: 5, unitPrice: 10 });
    await logic.settle();  // ← settle again after update

    const item = await store.bucket('items').get('1');
    expect(item.totalPrice).toBe(50);
  });
});
```

## Testing Reactive Views

```typescript
describe('reactive views', () => {
  let store: Store;
  let logic: Logic;

  beforeEach(async () => {
    store = await Store.start({ name: 'test-views' });
    logic = await Logic.start({ store });

    await store.defineBucket('orders', {
      key: 'id',
      schema: {
        id:     { type: 'string', required: true },
        status: { type: 'string', required: true },
        total:  { type: 'number', required: true },
      },
    });
  });

  afterEach(async () => {
    await logic.destroy();
    await store.stop();
  });

  it('updates view results reactively', async () => {
    await logic.defineView({
      name: 'paidOrders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    // Insert
    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await logic.settle();

    expect(logic.queryView('paidOrders')).toEqual([
      { id: '1', total: 100 },
    ]);

    // Another insert
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200 });
    await logic.settle();

    expect(logic.queryView('paidOrders')).toEqual([
      { id: '1', total: 100 },
      { id: '2', total: 200 },
    ]);
  });

  it('does not include filtered records', async () => {
    await logic.defineView({
      name: 'paidOrders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    await store.bucket('orders').insert({ id: '1', status: 'pending', total: 50 });
    await logic.settle();

    expect(logic.queryView('paidOrders')).toEqual([]);
  });
});
```

## Testing Subscriptions

When testing subscriber callbacks, set up the subscription **before** the mutation:

```typescript
it('notifies subscribers on change', async () => {
  await logic.defineView({
    name: 'allOrders',
    from: { o: 'orders' },
    select: { id: 'o.id', total: 'o.total' },
    reactive: true,
  });

  // Set up listener BEFORE the mutation
  const received: Record<string, unknown>[][] = [];
  const unsubscribe = logic.subscribeView('allOrders', (data) => {
    received.push(data);
  });

  await store.bucket('orders').insert({ id: '1', status: 'active', total: 100 });
  await logic.settle();

  expect(received.length).toBeGreaterThan(0);
  const lastUpdate = received[received.length - 1]!;
  expect(lastUpdate).toEqual([{ id: '1', total: 100 }]);

  unsubscribe();
});
```

## Common Pitfalls

### 1. Forgetting settle()

```typescript
// ✗ Wrong — view may not have refreshed yet
await store.bucket('orders').insert(order);
const results = logic.queryView('myView');  // might be stale!

// ✓ Correct
await store.bucket('orders').insert(order);
await logic.settle();
const results = logic.queryView('myView');  // guaranteed fresh
```

### 2. Using store.settle() Instead of logic.settle()

```typescript
// ✗ Wrong — computed fields and views may still be updating
await store.bucket('items').insert(item);
await store.settle();  // only waits for store events
expect(item.totalPrice).toBe(50);  // might not be computed yet!

// ✓ Correct
await store.bucket('items').insert(item);
await logic.settle();  // waits for everything
```

### 3. Setting Up Subscriber After the Mutation

```typescript
// ✗ Wrong — the callback won't fire for this mutation
await store.bucket('orders').insert(order);
const received: any[] = [];
logic.subscribeView('myView', (data) => received.push(data));
await logic.settle();
// received is still empty!

// ✓ Correct — subscribe first, then mutate
const received: any[] = [];
logic.subscribeView('myView', (data) => received.push(data));
await store.bucket('orders').insert(order);
await logic.settle();
// received has the update
```

## Complete Example: Test Suite

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

describe('Logic integration', () => {
  let store: Store;
  let logic: Logic;

  beforeEach(async () => {
    store = await Store.start({ name: 'integration-test' });
    logic = await Logic.start({ store });

    await store.defineBucket('products', {
      key: 'id',
      schema: {
        id:    { type: 'string', required: true },
        name:  { type: 'string', required: true },
        price: { type: 'number', required: true },
        stock: { type: 'number', required: true },
      },
    });
  });

  afterEach(async () => {
    await logic.destroy();
    await store.stop();
  });

  it('computed fields + reactive views work together', async () => {
    await logic.defineComputed('products', {
      value: {
        depends: ['price', 'stock'],
        expr: { $multiply: ['$price', '$stock'] },
      },
    });

    await logic.defineView({
      name: 'highValue',
      from: { p: 'products' },
      where: { 'p.value': { $gt: 500 } },
      select: { name: 'p.name', value: 'p.value' },
      reactive: true,
    });

    await store.bucket('products').insert({
      id: '1', name: 'Widget', price: 10, stock: 100,
    });
    await logic.settle();

    // value = 10 * 100 = 1000 > 500
    expect(logic.queryView('highValue')).toEqual([
      { name: 'Widget', value: 1000 },
    ]);

    // Reduce stock → value drops below threshold
    await store.bucket('products').update('1', {
      id: '1', name: 'Widget', price: 10, stock: 5,
    });
    await logic.settle();

    // value = 10 * 5 = 50, not > 500
    expect(logic.queryView('highValue')).toEqual([]);
  });

  it('constraints reject invalid records', async () => {
    await logic.defineConstraint({
      name: 'positive_price',
      on: 'products',
      expr: { $gt: ['$price', 0] },
      message: 'Price must be positive',
    });

    expect(() =>
      logic.validateRecord('products', { id: '1', name: 'X', price: -1, stock: 0 }, 'insert'),
    ).toThrow(ConstraintViolationError);

    expect(() =>
      logic.validateRecord('products', { id: '1', name: 'X', price: 10, stock: 0 }, 'insert'),
    ).not.toThrow();
  });
});
```

## Exercise

Write a test that:

1. Defines a computed field `margin` on a `products` bucket: `margin = price - cost`
2. Defines a reactive view `profitableProducts` that shows products where `margin > 0`
3. Subscribes to the view
4. Inserts a product with `price: 100, cost: 80` (margin = 20, profitable)
5. Inserts a product with `price: 50, cost: 60` (margin = -10, not profitable)
6. Asserts the view contains only the first product
7. Asserts the subscription callback fired (with the profitable product)

<details>
<summary>Solution</summary>

```typescript
it('filters by computed margin', async () => {
  await logic.defineComputed('products', {
    margin: {
      depends: ['price', 'cost'],
      expr: { $subtract: ['$price', '$cost'] },
    },
  });

  await logic.defineView({
    name: 'profitableProducts',
    from: { p: 'products' },
    where: { 'p.margin': { $gt: 0 } },
    select: { id: 'p.id', name: 'p.name', margin: 'p.margin' },
    reactive: true,
  });

  const received: Record<string, unknown>[][] = [];
  const unsubscribe = logic.subscribeView('profitableProducts', (data) => {
    received.push(data);
  });

  await store.bucket('products').insert({
    id: 'p1', name: 'Widget', price: 100, cost: 80,
  });
  await logic.settle();

  await store.bucket('products').insert({
    id: 'p2', name: 'Gadget', price: 50, cost: 60,
  });
  await logic.settle();

  // View shows only profitable product
  expect(logic.queryView('profitableProducts')).toEqual([
    { id: 'p1', name: 'Widget', margin: 20 },
  ]);

  // Subscription was called at least once
  expect(received.length).toBeGreaterThan(0);
  const lastUpdate = received[received.length - 1]!;
  expect(lastUpdate).toEqual([
    { id: 'p1', name: 'Widget', margin: 20 },
  ]);

  unsubscribe();
});
```

**Key points:**

- `settle()` after each mutation ensures computed fields and views are up to date
- Subscribe **before** inserting so the callback catches the updates
- The second product (negative margin) doesn't appear in the view
- Check `received.length` to verify the callback fired

</details>

## Summary

- **`logic.settle()`** waits for all async work: store events, computed recomputations, and view refreshes
- Always follow the **mutation → settle → assert** pattern in tests
- Use `logic.settle()`, not `store.settle()`, when testing Logic layer features
- Set up subscribers **before** mutations to catch updates
- `settle()` loops internally until quiescent — no work of any kind is pending
- Clean up with `logic.destroy()` and `store.stop()` in `afterEach`

## API Reference

- [Logic](../../reference/logic.md) — `Logic.settle()`, `Logic.destroy()`
- [Derived Views](../../reference/derived-views.md) — `subscribeView()`, `queryView()`

---

Next: [Saving Definitions](../10-persistence/01-saving-definitions.md)
