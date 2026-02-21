# Subscribe and Unsubscribe

Reactive views refresh automatically, but how do you **know** when results change? By subscribing to a view, you get a callback that fires every time the view re-materializes. This is the foundation for building real-time UIs, push notifications, and live dashboards.

## What You'll Learn

- How `subscribeView()` registers a callback for view updates
- Why `subscribeView()` does NOT fire with initial data
- How to get initial data alongside subscription
- How to unsubscribe and clean up
- How multiple subscribers work

## Subscribing to a View

Use `logic.subscribeView()` to register a callback:

```typescript
const unsubscribe = logic.subscribeView('activeOrders', (data) => {
  console.log('View updated:', data.length, 'records');
});
```

- **`data`** is the complete view result array (not a delta)
- The callback fires **after** each re-materialization (insert, update, or delete on source data)
- Returns a **sync unsubscribe function** — call it to stop receiving updates

## Initial Data Pattern

`subscribeView()` does **NOT** call the callback with the current results. You need to fetch initial data separately with `queryView()`:

```typescript
// ✗ Wrong — you'll miss initial data
logic.subscribeView('activeOrders', (data) => {
  renderDashboard(data);
});

// ✓ Correct — get initial data, then subscribe
const initial = logic.queryView('activeOrders');
renderDashboard(initial);

const unsubscribe = logic.subscribeView('activeOrders', (data) => {
  renderDashboard(data);
});
```

This separation is intentional: it gives you control over when and how you handle the initial snapshot versus incremental updates.

## Unsubscribing

The function returned by `subscribeView()` is synchronous — call it directly:

```typescript
const unsubscribe = logic.subscribeView('myView', callback);

// Later, when you no longer need updates:
unsubscribe();  // sync, no await needed
```

After unsubscribing, the callback will no longer fire. If the view has no more subscribers, it still keeps refreshing (as long as `reactive: true`) — the results are just not pushed anywhere.

## Multiple Subscribers

A view can have multiple subscribers. Each receives the same data independently:

```typescript
const unsub1 = logic.subscribeView('dashboard', (data) => {
  updateUI(data);
});

const unsub2 = logic.subscribeView('dashboard', (data) => {
  logToAnalytics(data);
});

// Unsubscribe independently
unsub1();  // UI stops updating, analytics continues
```

## Complete Example: Real-Time Order Feed

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'subscribe-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:     { type: 'string', required: true },
      status: { type: 'string', required: true },
      total:  { type: 'number', required: true },
    },
  });

  // Seed data
  await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
  await store.bucket('orders').insert({ id: '2', status: 'pending', total: 200 });

  // Define reactive view
  await logic.defineView({
    name: 'paidOrders',
    from: { o: 'orders' },
    where: { 'o.status': 'paid' },
    select: { id: 'o.id', total: 'o.total' },
    reactive: true,
  });

  // Get initial data
  const initial = logic.queryView('paidOrders');
  console.log('Initial paid orders:', initial);
  // → [{ id: '1', total: 100 }]

  // Track all updates
  const updates: Record<string, unknown>[][] = [];
  const unsubscribe = logic.subscribeView('paidOrders', (data) => {
    updates.push(data);
    console.log(`Update #${updates.length}: ${data.length} paid orders`);
  });

  // New paid order → callback fires
  await store.bucket('orders').insert({ id: '3', status: 'paid', total: 300 });
  await logic.settle();
  // → Update #1: 2 paid orders

  // Pending order becomes paid → callback fires
  await store.bucket('orders').update('2', { id: '2', status: 'paid', total: 200 });
  await logic.settle();
  // → Update #2: 3 paid orders

  // Pending order inserted → callback does NOT fire (irrelevant to view)
  await store.bucket('orders').insert({ id: '4', status: 'pending', total: 50 });
  await logic.settle();
  // (no callback — the insert is filtered out)

  console.log(`Total updates received: ${updates.length}`); // 2

  // Clean up
  unsubscribe();
  await logic.destroy();
  await store.stop();
}

main();
```

## Subscription Lifecycle

```text
  logic.subscribeView('myView', callback)
        │
        │  Returns () => void (unsubscribe)
        │
        ▼
  ┌─────────────────────────────────────────┐
  │  Active subscription                     │
  │                                          │
  │  Source mutation → settle() → callback   │
  │  Source mutation → settle() → callback   │
  │  Source mutation → settle() → callback   │
  │  ...                                     │
  └─────────────────────────────────────────┘
        │
  unsubscribe()
        │
        ▼
  (no more callbacks)
```

## Pattern: Subscribe with Cleanup

A common pattern for managing subscription lifecycle:

```typescript
function createLiveFeed(logic: Logic, viewName: string) {
  let results = logic.queryView(viewName);

  const unsubscribe = logic.subscribeView(viewName, (data) => {
    results = data;
    onUpdate(results);
  });

  function onUpdate(data: Record<string, unknown>[]) {
    console.log(`[${viewName}] ${data.length} records`);
  }

  // Initial render
  onUpdate(results);

  // Return cleanup function
  return () => {
    unsubscribe();
  };
}

// Usage
const cleanup = createLiveFeed(logic, 'dashboard');
// ... later
cleanup();
```

## Exercise

Create a reactive view `highValueOrders` that shows orders with `total > 500`. Subscribe to it and track how many times the callback fires as you:

1. Insert an order with total 100 (should NOT trigger callback)
2. Insert an order with total 1000 (should trigger callback)
3. Update the first order's total to 600 (should trigger callback)

<details>
<summary>Solution</summary>

```typescript
await logic.defineView({
  name: 'highValueOrders',
  from: { o: 'orders' },
  where: { 'o.total': { $gt: 500 } },
  select: { id: 'o.id', total: 'o.total' },
  reactive: true,
});

let callbackCount = 0;
const unsubscribe = logic.subscribeView('highValueOrders', (data) => {
  callbackCount++;
  console.log(`Callback #${callbackCount}: ${data.length} high-value orders`);
});

// 1. Low value — no callback
await store.bucket('orders').insert({ id: 'o1', total: 100, status: 'active' });
await logic.settle();
console.log(`After low-value insert: ${callbackCount} callbacks`); // 0

// 2. High value — callback fires
await store.bucket('orders').insert({ id: 'o2', total: 1000, status: 'active' });
await logic.settle();
console.log(`After high-value insert: ${callbackCount} callbacks`); // 1

// 3. Update to high value — callback fires
await store.bucket('orders').update('o1', { id: 'o1', total: 600, status: 'active' });
await logic.settle();
console.log(`After update to high value: ${callbackCount} callbacks`); // 2

unsubscribe();
```

**Key points:**

- The relevance check skips the low-value insert entirely
- The high-value insert triggers a refresh and callback
- The update from 100 → 600 crosses the threshold, triggering a callback
- Always `settle()` before checking callback counts

</details>

## Summary

- **`subscribeView()`** registers a callback that fires on every view re-materialization
- The callback receives the **complete result array** (not a delta)
- **Does NOT fire with initial data** — use `queryView()` to get the initial snapshot
- Returns a **sync unsubscribe function** `() => void`
- Multiple subscribers per view are supported; each is independent
- Irrelevant changes (filtered out by `where`) don't trigger callbacks
- Always call **`settle()`** after mutations before asserting callback behavior

## API Reference

- [Derived Views](../../reference/derived-views.md) — `subscribeView()`, `queryView()`
- [Logic](../../reference/logic.md) — `Logic.subscribeView()`, `Logic.queryView()`

---

Next: [Settle and Testing](./03-settle-and-testing.md)
