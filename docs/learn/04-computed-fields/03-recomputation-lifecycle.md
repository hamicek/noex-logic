# Recomputation Lifecycle

You know that computed fields recompute automatically on insert and update. But when exactly does recomputation trigger? Why doesn't a computed update cause an infinite loop? And how does `settle()` ensure you can safely read the results? This chapter answers these questions by examining the recomputation lifecycle in detail.

## What You'll Learn

- Exactly when recomputation triggers (and when it doesn't)
- How source field change detection works
- Why computed updates don't cause infinite loops
- How `settle()` works internally
- Testing patterns for computed fields

## When Recomputation Triggers

Recomputation is driven by two store events:

### On Insert

Every insert into a bucket with computed fields triggers recomputation — no conditions, no exceptions. The system evaluates all computed fields for the new record:

```text
  store.bucket('items').insert({ id: '1', qty: 5, price: 10 })
        │
        ▼
  Store emits 'bucket.items.inserted'
        │
        ▼
  ComputedManager.#handleInserted()
        │
        ▼
  Recompute ALL computed fields for this record
  (regardless of which fields were provided)
```

### On Update — Only When Source Dependencies Changed

Updates are more selective. The system checks if **any source dependency field** changed between the old and new record. If none changed, recomputation is skipped entirely:

```typescript
await logic.defineComputed('items', {
  total: {
    depends: ['qty', 'price'],  // source dependencies
    expr: { $multiply: ['$qty', '$price'] },
  },
});

// Updating a dependency → recomputes
await items.update('1', { qty: 8 });       // 'qty' is in depends → recompute
await items.update('1', { price: 15 });    // 'price' is in depends → recompute

// Updating a non-dependency → does NOT recompute
await items.update('1', { name: 'Widget' }); // 'name' not in depends → skip
```

The change detection uses value comparison, not reference equality:

```text
  store.bucket('items').update('1', { qty: 8 })
        │
        ▼
  Store emits 'bucket.items.updated' with oldRecord and newRecord
        │
        ▼
  ComputedManager.#handleUpdated()
        │
        ▼
  For each source dependency field:
    Is resolveField(oldRecord, field) !== resolveField(newRecord, field)?
        │
        ├── Yes for any field → recompute
        └── No for all fields → skip (no work needed)
```

### Value Equality

The change detection compares values carefully:

| Comparison | Result | Notes |
|-----------|--------|-------|
| `5 === 5` | equal | Same primitive |
| `5 !== 8` | changed | Different values |
| `NaN` vs `NaN` | equal | Special-cased |
| `{ a: 1 }` vs `{ a: 1 }` | equal | JSON comparison for objects |
| `null` vs `undefined` | changed | Different |

This means updating a field to the same value it already has does **not** trigger recomputation.

## Why Computed Updates Don't Loop

When the system recomputes and writes `{ total: 80 }` back to the record, that's a store update. It emits another `updated` event. So why doesn't this trigger another recomputation?

The answer lies in the distinction between **source dependencies** and **computed field values**:

```text
  Source fields:   qty, price      ← listed in 'depends'
  Computed fields: total           ← the field being computed

  Step 1: User updates qty from 5 to 8
          → 'qty' is a source dependency → changed → RECOMPUTE
          → total becomes 80

  Step 2: System writes { total: 80 }
          → Store emits 'updated' event
          → Check source dependencies: qty? same. price? same.
          → No source dependency changed → SKIP

  No infinite loop.
```

The key insight: **computed updates only modify computed field values**, and the handler only checks **source dependency fields** for changes. Since computed fields are never in the source fields set, the computed update's event is always skipped.

This is a structural guarantee, not a flag-based mechanism. There's no `isComputedUpdate` flag that could fail or be forgotten. The architecture makes infinite loops impossible.

```text
  User mutation                    Computed update
  ┌─────────────────┐             ┌─────────────────┐
  │ update('1', {   │             │ update('1', {   │
  │   qty: 8        │  triggers   │   total: 80     │  source deps
  │ })              │────────────▶│ })              │───unchanged──▶ STOP
  └─────────────────┘  recompute  └─────────────────┘
        │                               │
        ▼                               ▼
  Source dep 'qty'                Source deps 'qty', 'price'
  changed: 5→8                    unchanged (both same)
  → RECOMPUTE                     → SKIP
```

## How settle() Works

Recomputation is **asynchronous**. When an insert or update event fires, the recomputation is enqueued as a microtask. This means the computed values aren't available immediately:

```typescript
await items.insert({ id: '1', qty: 5, price: 10 });
// At this point, the 'inserted' event has fired,
// but recomputation hasn't finished yet.

const record = await items.get('1');
// record.total might be undefined — race condition!
```

`logic.settle()` waits for all pending recomputations:

```typescript
await items.insert({ id: '1', qty: 5, price: 10 });
await logic.settle();

const record = await items.get('1');
// record.total is guaranteed to be 50
```

### Inside settle()

The settle process has two layers:

```text
  logic.settle()
        │
        ▼
  1. computed.settle()
     ├── store.settle()           ← wait for pending store events
     └── while (inflight > 0):
         ├── await all inflight   ← wait for recomputations
         └── store.settle()       ← wait for store events from recomputations
        │
        ▼
  2. views.settle()               ← wait for view refreshes (covered later)
```

The loop in step 1 is important: a recomputation writes to the store, which might trigger another event (though for computed fields, the source dependency check prevents cascading). The loop ensures everything has truly settled.

## Testing Patterns

### Pattern 1: Insert → Settle → Assert

The most common pattern:

```typescript
const items = store.bucket('items');

await items.insert({ id: '1', qty: 5, price: 10 });
await logic.settle();

const record = await items.get('1') as any;
expect(record.total).toBe(50);
```

### Pattern 2: Update → Settle → Assert

```typescript
await items.update('1', { qty: 8 });
await logic.settle();

const record = await items.get('1') as any;
expect(record.total).toBe(80);
```

### Pattern 3: Multiple Mutations → Single Settle

If you make multiple changes, you only need one `settle()` at the end:

```typescript
await items.insert({ id: '1', qty: 5, price: 10 });
await items.insert({ id: '2', qty: 3, price: 20 });
await items.update('1', { qty: 8 });
await logic.settle();

const r1 = await items.get('1') as any;
const r2 = await items.get('2') as any;
expect(r1.total).toBe(80);
expect(r2.total).toBe(60);
```

### Pattern 4: Verify Non-Recomputation

To verify that a non-dependency update doesn't trigger recomputation, check that the computed value remains unchanged:

```typescript
await items.insert({ id: '1', qty: 5, price: 10 });
await logic.settle();

const before = await items.get('1') as any;
expect(before.total).toBe(50);

// Update a non-dependency field
await items.update('1', { name: 'Widget' });
await logic.settle();

const after = await items.get('1') as any;
expect(after.total).toBe(50); // unchanged — no recomputation
```

## Complete Example: Tracking Recomputation

A complete test demonstrating the full recomputation lifecycle:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'lifecycle-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      qty:       { type: 'number', required: true },
      unitPrice: { type: 'number', required: true },
    },
  });

  await logic.defineComputed('orders', {
    subtotal: {
      depends: ['qty', 'unitPrice'],
      expr: { $multiply: ['$qty', '$unitPrice'] },
    },
    total: {
      depends: ['subtotal'],
      expr: { $round: ['$subtotal', 2] },
    },
  });

  const orders = store.bucket('orders');

  // 1. Insert triggers recomputation
  await orders.insert({ id: 'o1', qty: 3, unitPrice: 29.99 });
  await logic.settle();
  let record = await orders.get('o1') as any;
  console.log('After insert:', record.subtotal, record.total);
  // After insert: 89.97 89.97

  // 2. Update dependency triggers recomputation
  await orders.update('o1', { qty: 5 });
  await logic.settle();
  record = await orders.get('o1') as any;
  console.log('After qty update:', record.subtotal, record.total);
  // After qty update: 149.95 149.95

  // 3. Update non-dependency does NOT trigger recomputation
  await orders.update('o1', { note: 'Rush order' });
  await logic.settle();
  record = await orders.get('o1') as any;
  console.log('After note update:', record.subtotal, record.total);
  // After note update: 149.95 149.95 (unchanged)

  // 4. Drop computed fields — no more recomputation
  await logic.dropComputed('orders');
  await orders.update('o1', { qty: 10 });
  await logic.settle();
  record = await orders.get('o1') as any;
  console.log('After drop + qty update:', record.subtotal, record.total);
  // After drop + qty update: 149.95 149.95 (stale — no recomputation)

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Consider this computed field definition:

```typescript
await logic.defineComputed('products', {
  discountedPrice: {
    depends: ['price', 'discountPercent'],
    expr: { $multiply: ['$price', { $subtract: [1, { $divide: ['$discountPercent', 100] }] }] },
  },
});
```

For each of the following updates, determine whether recomputation will happen:

1. `update('p1', { price: 200 })`
2. `update('p1', { name: 'New Name' })`
3. `update('p1', { discountPercent: 15 })`
4. `update('p1', { discountedPrice: 999 })`
5. `update('p1', { price: 100 })` when the current price is already 100

<details>
<summary>Solution</summary>

1. **Yes** — `price` is in `depends`
2. **No** — `name` is not in `depends`
3. **Yes** — `discountPercent` is in `depends`
4. **No** — `discountedPrice` is a computed field, not a source dependency. The system checks source dependencies (`price`, `discountPercent`), which haven't changed. The manually set value will be overwritten on the next recomputation triggered by a source dependency change.
5. **No** — even though `price` is in `depends`, the value hasn't actually changed (100 → 100). The value equality check detects this and skips recomputation.

</details>

## Summary

- Recomputation triggers on **every insert** and on **updates where source dependency values changed**
- Non-dependency field updates are **skipped** — no wasted work
- Value equality comparison prevents recomputation when a field is updated to the same value
- Computed updates **cannot cause infinite loops** — this is a structural guarantee, not a flag. Computed updates only change computed field values, and only source dependency changes trigger recomputation
- Recomputation is **asynchronous** — use `settle()` to wait for all pending recomputations before reading results
- `settle()` loops internally until all in-flight recomputations and their store events have fully resolved
- In tests, follow the pattern: **mutate → settle → assert**

## API Reference

- [Computed Fields](../../reference/computed-fields.md) — `settle()`, recomputation behavior

---

Next: [What Are Derived Views?](../05-derived-views-basics/01-what-are-views.md)
