# Your First Logic Instance

You've seen what noex-logic offers at a high level. Now it's time to write real code. In this chapter you'll install the library, start a Logic instance, explore its lifecycle, and shut it down cleanly. By the end, you'll have a running Logic layer ready for expressions, computed fields, views, and constraints.

## What You'll Learn

- How to install `@hamicek/noex-logic` and its peer dependency
- How to start a Logic instance with `Logic.start()` and configure it with `LogicConfig`
- The full lifecycle: start, define, use, settle, destroy
- How to evaluate expressions directly with `evaluateExpression()`
- How to validate expressions before use with `validateExpression()`

## Installation

noex-logic builds on `@hamicek/noex-store`, which in turn builds on `@hamicek/noex`. Install all three:

```bash
npm install @hamicek/noex-logic @hamicek/noex-store @hamicek/noex
```

`@hamicek/noex-store` provides the data layer (buckets, schemas, CRUD). `@hamicek/noex` provides the actor framework (GenServer, Supervisor) and persistence adapters.

## Starting a Logic Instance

A Logic instance is created with the async factory method `Logic.start()`:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

const store = await Store.start();
const logic = await Logic.start({ store });
```

That's it. The logic layer is running. Under the hood, `Logic.start()` does the following:

```text
  Logic.start({ store, persistence? })
        │
        ├── 1. Create ExpressionEvaluator (register 30+ built-in operators)
        ├── 2. Create ComputedManager (watches bucket events)
        ├── 3. Create ViewManager (materializes queries)
        ├── 4. Create ConstraintManager (validates mutations)
        ├── 5. Create LogicPersistence (if adapter provided)
        ├── 6. Restore saved definitions (if persistence enabled)
        │
        ▼
  Logic instance (ready for defineComputed, defineView, …)
```

The constructor is private — you always use `Logic.start()`. This ensures all async initialization (restoring persisted definitions) completes before you get a Logic reference.

## LogicConfig

`Logic.start()` accepts a configuration object with two fields:

```typescript
const logic = await Logic.start({
  store: store,
  persistence: adapter,  // optional
});
```

| Option | Type | Required | Purpose |
|--------|------|----------|---------|
| `store` | `Store` | Yes | The noex-store instance — provides data and events |
| `persistence` | `StorageAdapter` | No | Storage adapter for persisting definitions across restarts |

### The Store Dependency

noex-logic requires a running store. The Logic instance subscribes to store events (inserts, updates, deletes) to trigger recomputations and view refreshes. You must start the store before starting Logic:

```typescript
// ✓ Correct: start store first
const store = await Store.start();
const logic = await Logic.start({ store });

// ✗ Wrong: cannot pass an unstarted store
```

### Persistence (Optional)

By default, definitions (computed fields, views, constraints) live only in memory. If you provide a `StorageAdapter`, they are automatically saved and restored on restart:

```typescript
import { MemoryAdapter } from '@hamicek/noex';

const adapter = new MemoryAdapter();
const logic = await Logic.start({ store, persistence: adapter });

// Definitions are now persisted automatically
await logic.defineComputed('orders', { /* … */ });
// Saved to adapter under key 'logic:computed:orders'
```

We'll cover persistence in detail in a later chapter. For now, skip it.

## Logic Lifecycle

A Logic instance has three phases:

```text
┌───────────────────────────────────────────────────────────┐
│                    LOGIC LIFECYCLE                          │
│                                                            │
│   Logic.start({ store })                                   │
│        │                                                   │
│        ▼                                                   │
│   ┌────────────────────────────────────────────────────┐  │
│   │                     RUNNING                         │  │
│   │                                                     │  │
│   │  defineComputed()  ── auto-recompute fields         │  │
│   │  defineView()      ── cross-bucket queries          │  │
│   │  defineConstraint()── validation rules              │  │
│   │  queryView()       ── read view results             │  │
│   │  subscribeView()   ── reactive subscriptions        │  │
│   │  validateRecord()  ── check constraints             │  │
│   │  evaluateExpression() ── ad-hoc evaluation          │  │
│   │  validateExpression() ── check expression syntax    │  │
│   │  settle()          ── wait for pending work         │  │
│   └──────────────────────────┬─────────────────────────┘  │
│                              │                             │
│                     logic.destroy()                        │
│                              │                             │
│                              ▼                             │
│   ┌────────────────────────────────────────────────────┐  │
│   │                    DESTROYED                        │  │
│   │                                                     │  │
│   │  Event subscriptions removed                        │  │
│   │  Reactive views unsubscribed                        │  │
│   │  Computed watchers detached                         │  │
│   │  All internal state released                        │  │
│   └────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────┘
```

### Starting

`Logic.start()` is the only way to create a Logic instance. It returns a `Promise<Logic>`:

```typescript
const logic = await Logic.start({ store });
// Logic is fully initialized and ready for definitions
```

### Running

Once started, you can define computed fields, views, and constraints. All operations are immediately active — there's no explicit "enable" step.

### Settling

Computed field recomputations and reactive view refreshes happen asynchronously. If you need to ensure all pending work is done (for example, before assertions in a test), call `settle()`:

```typescript
await store.bucket('orders').insert({ qty: 5, unitPrice: 100 });

// Computed fields are recomputing asynchronously…
await logic.settle();

// Now all recomputations are done — safe to read
const order = await store.bucket('orders').get('1');
console.log(order?.total); // 500
```

### Destroying

Always destroy the Logic instance when you're done. `destroy()` removes all event subscriptions and releases resources:

```typescript
await logic.destroy();
await store.stop();
```

Destroy Logic **before** stopping the store. The Logic instance must detach its event listeners while the store is still running.

## Evaluating Expressions Directly

You can use the Logic instance to evaluate expressions without defining computed fields or views. This is useful for one-off calculations:

```typescript
const result = logic.evaluateExpression(
  { $multiply: ['$price', '$quantity'] },
  { record: { price: 25, quantity: 4 } },
);
console.log(result); // 100
```

The first argument is the expression (JSON tree). The second is the `EvalContext` — an object with a `record` field containing the data to evaluate against.

## Validating Expressions

Before using an expression (especially one from user input), you can validate it:

```typescript
const result = logic.validateExpression(
  { $add: ['$price', '$tax'] },
);

console.log(result.valid);            // true
console.log(result.errors);           // []
console.log(result.referencedFields); // Set { 'price', 'tax' }
```

Validation checks operator names, argument counts, nesting depth, and returns the set of referenced fields. We'll cover this in detail in the expression language chapter.

## Complete Example

Putting it all together — start a store, start Logic, evaluate an expression, and clean up:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  // 1. Start the store
  const store = await Store.start({ name: 'first-logic' });
  console.log(`Store "${store.name}" started`);

  // 2. Start the logic layer
  const logic = await Logic.start({ store });
  console.log('Logic started');

  // 3. Evaluate an expression directly
  const totalPrice = logic.evaluateExpression(
    { $multiply: [{ $add: ['$price', '$tax'] }, '$qty'] },
    { record: { price: 100, tax: 21, qty: 3 } },
  );
  console.log('Total price:', totalPrice); // 363

  // 4. Validate an expression
  const validation = logic.validateExpression(
    { $multiply: ['$a', '$b'] },
  );
  console.log('Valid:', validation.valid);                // true
  console.log('Fields:', [...validation.referencedFields]); // ['a', 'b']

  // 5. Validate an invalid expression
  const bad = logic.validateExpression(
    { $add: 'not-an-array' },
  );
  console.log('Valid:', bad.valid);   // false
  console.log('Errors:', bad.errors); // ['$add expects [a, b], got string']

  // 6. Clean up
  await logic.destroy();
  await store.stop();
  console.log('Shutdown complete');
}

main();
```

## Exercise

Without running the code, predict the output of each `evaluateExpression` call:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function quiz() {
  const store = await Store.start();
  const logic = await Logic.start({ store });

  const ctx = { record: { a: 10, b: 3, name: 'Alice' } };

  // Q1:
  console.log('Q1:', logic.evaluateExpression({ $add: ['$a', '$b'] }, ctx));

  // Q2:
  console.log('Q2:', logic.evaluateExpression({ $subtract: ['$a', '$b'] }, ctx));

  // Q3:
  console.log('Q3:', logic.evaluateExpression(
    { $multiply: ['$a', { $add: ['$b', 2] }] },
    ctx,
  ));

  // Q4:
  console.log('Q4:', logic.evaluateExpression(
    { $concat: ['Hello, ', '$name', '!'] },
    ctx,
  ));

  // Q5:
  console.log('Q5:', logic.evaluateExpression(42, ctx));

  await logic.destroy();
  await store.stop();
}

quiz();
```

<details>
<summary>Solution</summary>

**Q1: `13`**
`$add: [10, 3]` → 10 + 3 = 13

**Q2: `7`**
`$subtract: [10, 3]` → 10 - 3 = 7

**Q3: `50`**
Inner: `$add: [3, 2]` → 5. Outer: `$multiply: [10, 5]` → 50

**Q4: `'Hello, Alice!'`**
`$concat` joins all parts as strings: "Hello, " + "Alice" + "!" = "Hello, Alice!"

**Q5: `42`**
A literal value evaluates to itself. No operator, no field reference — just the number 42.

</details>

## Summary

- Install `@hamicek/noex-logic` alongside `@hamicek/noex-store` and `@hamicek/noex`
- Create a Logic instance with `await Logic.start({ store })` — the constructor is private
- `LogicConfig` accepts `store` (required) and `persistence` (optional `StorageAdapter`)
- The lifecycle is: **start** → **define and use** → **settle** → **destroy**
- `evaluateExpression(expr, ctx)` evaluates a JSON expression against a record context
- `validateExpression(expr)` checks syntax, operator arguments, and returns referenced fields
- `settle()` waits for all pending recomputations — essential in tests
- Always call `logic.destroy()` before `store.stop()` to clean up event subscriptions

## API Reference

- [Logic](../../reference/logic.md) — `Logic.start()`, `LogicConfig`, `settle()`, `destroy()`
- [Expression Evaluator](../../reference/expression-evaluator.md) — `evaluateExpression()`, `EvalContext`
- [Validator](../../reference/validator.md) — `validateExpression()`, `ValidationResult`

---

Next: [Expression Basics](./02-expressions-basics.md)
