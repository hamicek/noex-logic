# Data Flow

Understanding how data flows through noex-logic helps you reason about when computations happen, what triggers a view refresh, and where constraints are enforced. This chapter maps out the complete pipeline from a store mutation to the final subscriber callback.

## What You'll Learn

- How the four subsystems (Expression Evaluator, ComputedManager, ViewManager, ConstraintManager) collaborate
- The role of the `Logic` class as orchestrator
- The event-driven pipeline from store mutations to subscriber notifications
- Where constraint validation fits in the flow

## The Four Subsystems

noex-logic is composed of four independent subsystems, orchestrated by the `Logic` class:

```text
┌──────────────────────────────────────────────────────────┐
│                        Logic                             │
│                    (orchestrator)                         │
│                                                          │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────┐  │
│  │  Expression   │  │  Computed    │  │  Constraint   │  │
│  │  Evaluator    │  │  Manager     │  │  Manager      │  │
│  │              │  │              │  │               │  │
│  │  evaluate()  │  │  define()    │  │  define()     │  │
│  │  validate()  │  │  drop()     │  │  validate()   │  │
│  │              │  │  settle()   │  │  drop()       │  │
│  └──────┬───────┘  └──────┬───────┘  └───────┬───────┘  │
│         │                 │                   │          │
│         │  ┌──────────────┴───────────┐       │          │
│         │  │       ViewManager        │       │          │
│         │  │                          │       │          │
│         │  │  define()  query()       │       │          │
│         │  │  subscribe() explain()   │       │          │
│         │  │  settle()  drop()        │       │          │
│         │  └──────────────────────────┘       │          │
│         │                                     │          │
└─────────┼─────────────────────────────────────┼──────────┘
          │                                     │
          ▼                                     ▼
   Used by all three managers          Called on-demand by
   for expression evaluation           application code
```

Each subsystem has a clear responsibility:

| Subsystem | Responsibility |
|-----------|---------------|
| **ExpressionEvaluator** | Evaluates JSON expression trees. Used by all three managers. Stateless — holds only operator registrations. |
| **ComputedManager** | Watches store events (`inserted`, `updated`), recomputes derived field values, writes them back to the store. |
| **ViewManager** | Materializes cross-bucket queries, maintains incremental indexes, notifies subscribers on data changes. |
| **ConstraintManager** | Evaluates boolean expressions against records on demand. Does NOT watch store events — validation is caller-initiated. |

## The Mutation Pipeline

Here's the complete data flow when a record is inserted:

```text
  Application code
      │
      │  1. logic.validateRecord('orders', record, 'insert')
      │     ┌─────────────────────┐
      ├────►│ ConstraintManager    │──► throws ConstraintViolationError
      │     │ validate()          │    if expression evaluates to false
      │     └─────────────────────┘
      │
      │  2. store.bucket('orders').insert(record)
      │     ┌─────────────────────┐
      ├────►│ Store               │
      │     └────────┬────────────┘
      │              │
      │              │  emits: bucket.orders.inserted
      │              │
      │     ┌────────▼────────────┐
      │     │ ComputedManager     │  3. Recomputes derived fields
      │     │ (event listener)    │     evaluates expressions
      │     └────────┬────────────┘     writes updated record back
      │              │
      │              │  store.bucket('orders').update(key, computedValues)
      │              │  emits: bucket.orders.updated
      │              │
      │     ┌────────▼────────────┐
      │     │ ViewManager         │  4. Receives delta
      │     │ (event listener)    │     applies incremental update
      │     └────────┬────────────┘     or triggers full recompute
      │              │
      │              │  notifies subscribers
      │              │
      │     ┌────────▼────────────┐
      │     │ Subscriber          │  5. Callback with new results
      │     │ callbacks           │
      │     └─────────────────────┘
```

Key observations:

1. **Constraint validation is synchronous and on-demand** — you call it explicitly before the mutation. It does not subscribe to store events.
2. **Computed recomputation is asynchronous and automatic** — triggered by store events, not by application code.
3. **View refresh is asynchronous and automatic** — triggered by store events (including the computed field update event).
4. **Views see computed values** — because the computed update event triggers a second view refresh.

## ComputedManager Event Flow

When ComputedManager is registered for a bucket, it subscribes to two events:

```text
  Store event: bucket.orders.inserted
      │
      ▼
  ComputedManager listener
      │
      ├─ For each computed field (in topological order):
      │   ├─ Evaluate expression with record as context
      │   └─ Collect computed values
      │
      └─ store.bucket('orders').update(key, { totalPrice: 300, ... })
           │
           └─ Emits: bucket.orders.updated
```

For update events, ComputedManager checks whether any **source field** changed:

```text
  Store event: bucket.orders.updated
      │
      ▼
  ComputedManager listener
      │
      ├─ Check: did any field in `depends` change?
      │   ├─ YES → recompute all computed fields, write update
      │   └─ NO  → skip (prevents infinite loop)
```

This dependency-check mechanism prevents infinite loops: a computed field update changes only computed values, which are not in any field's `depends` list.

## ViewManager Event Flow

ViewManager subscribes to `bucket.{name}.*` for each source bucket:

```text
  Store event: bucket.orders.updated
      │
      ▼
  ViewManager listener
      │
      ├─ Build ViewDelta (type, alias, key, record, oldRecord)
      │
      ├─ Check relevance (can skip if WHERE has a simple equality
      │   that the delta doesn't match)
      │
      ├─ Try incremental path:
      │   ├─ SimpleViewState.applyDelta()
      │   ├─ JoinViewState.applyDelta()
      │   └─ AggregateViewState.applyDelta()
      │
      ├─ If incremental succeeded:
      │   ├─ Notify subscribers
      │   └─ Cascade to dependent views (@viewName references)
      │
      └─ If incremental failed:
          └─ Full recompute (fetch all sources, re-execute compiled view)
```

## Logic as Orchestrator

The `Logic` class ties everything together but doesn't implement any logic itself:

```text
  logic.defineComputed('orders', fields)
      │
      ├─► computed.define(config)       ← memory + event subscriptions
      └─► persistence.saveComputed()    ← storage

  logic.defineView(definition)
      │
      ├─► views.define(definition)      ← memory + materialization + reactivity
      └─► persistence.saveView()        ← storage

  logic.settle()
      │
      ├─► computed.settle()             ← wait for recomputations
      └─► views.settle()               ← wait for view refreshes
```

`settle()` is the synchronization point — it waits for all asynchronous work across both managers to complete.

## Exercise

Draw (on paper or in your head) the data flow for this scenario:

1. A reactive view `activeOrders` filters orders where `status = 'active'`
2. A computed field `totalPrice` is defined on `orders` (qty * unitPrice)
3. An application inserts a new order with `status: 'active', qty: 3, unitPrice: 100`

How many store events are emitted? How many times does the view refresh?

<details>
<summary>Solution</summary>

**Events:**

1. `bucket.orders.inserted` — from the initial insert
2. `bucket.orders.updated` — from ComputedManager writing `totalPrice: 300`

**View refreshes:**

The view refreshes **twice**:

1. First refresh: triggered by the `inserted` event — the view adds the record (it matches `status = 'active'`), but `totalPrice` may not be computed yet.
2. Second refresh: triggered by the `updated` event — the view updates the record, now with `totalPrice: 300`.

After `logic.settle()`, the view shows the record with the computed `totalPrice`.

**This is why `settle()` is essential** — without it, you might query the view between these two refreshes and see a stale `totalPrice`.

</details>

## Summary

- **ExpressionEvaluator** is stateless — used by all three managers for evaluation
- **ComputedManager** listens to `inserted`/`updated` events and writes computed values back to the store
- **ViewManager** listens to all bucket events, applies incremental deltas when possible, and notifies subscribers
- **ConstraintManager** is on-demand — called explicitly by application code, not event-driven
- **Logic** orchestrates all subsystems and provides `settle()` for synchronization
- The mutation pipeline: validate -> insert -> compute -> view refresh -> subscriber callback

## API Reference

- [Logic](../../reference/logic.md) — `Logic.start()`, `settle()`, `destroy()`
- [Computed Fields](../../reference/computed-fields.md) — `ComputedManager`
- [Derived Views](../../reference/derived-views.md) — `ViewManager`
- [Constraints](../../reference/constraints.md) — `ConstraintManager`

---

Next: [Materialization Strategies](./02-materialization-strategies.md)
