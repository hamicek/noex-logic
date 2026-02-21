# Saving Definitions

When your application restarts, all in-memory logic definitions (computed fields, views, constraints) are lost. You'd have to call `defineComputed()`, `defineView()`, and `defineConstraint()` again on every boot. With persistence, definitions are automatically saved when you define them and deleted when you drop them — so a restart brings everything back.

## What You'll Learn

- How to enable persistence with the `persistence` option in `Logic.start()`
- What happens automatically when you `defineComputed()`, `defineView()`, or `defineConstraint()`
- How key prefixes organize definitions in the storage backend
- How `drop*()` methods clean up persisted data

## Enabling Persistence

Pass a `StorageAdapter` to `Logic.start()`:

```typescript
import { Store } from '@hamicek/noex-store';
import { MemoryAdapter } from '@hamicek/noex';
import { Logic } from '@hamicek/noex-logic';

const store = await Store.start({ name: 'my-app' });
const adapter = new MemoryAdapter();

const logic = await Logic.start({
  store,
  persistence: adapter,
});
```

Any `StorageAdapter` implementation works — `MemoryAdapter` (for testing), `FileAdapter`, `SQLiteAdapter`, or your own custom backend. The Logic layer only uses three operations from the adapter: `save()`, `load()`, `delete()`, and `listKeys()`.

Without `persistence`, Logic works identically but nothing survives a restart.

## Automatic Save on Define

Every `define*()` call persists the definition immediately after it takes effect:

```text
  logic.defineComputed('orders', fields)
      │
      ├─► ComputedManager.define()    ← registers in memory
      │
      └─► LogicPersistence.save()     ← writes to adapter
              key: "logic:computed:orders"
              value: { bucket: 'orders', fields: { ... } }
```

The same pattern applies to all three definition types:

| Method | Persistence key | Stored value |
|--------|----------------|--------------|
| `defineComputed(bucket, fields)` | `logic:computed:{bucket}` | `ComputedFieldsConfig` |
| `defineView(definition)` | `logic:view:{name}` | `DerivedViewDefinition` |
| `defineConstraint(constraint)` | `logic:constraint:{name}` | `ConstraintDefinition` |

Each entry is wrapped in a `PersistedState` envelope with metadata:

```typescript
{
  state: { /* the actual definition */ },
  metadata: {
    persistedAt: 1708534200000,  // Date.now()
    serverId: 'noex-logic',
    schemaVersion: 1,
  }
}
```

## Automatic Delete on Drop

When you drop a definition, the persisted entry is deleted:

```typescript
// Removes from memory AND from the storage adapter
await logic.dropComputed('orders');
// → adapter.delete('logic:computed:orders')

await logic.dropView('activeOrders');
// → adapter.delete('logic:view:activeOrders')

await logic.dropConstraint('positive_price');
// → adapter.delete('logic:constraint:positive_price')
```

If the definition didn't exist, `drop*()` returns `false` and no delete is attempted.

## Key Prefix Scheme

All logic definitions share the adapter's key space using distinct prefixes:

```text
logic:computed:orders          ← computed fields for "orders" bucket
logic:computed:products        ← computed fields for "products" bucket
logic:view:activeOrders        ← derived view "activeOrders"
logic:view:monthlySummary      ← derived view "monthlySummary"
logic:constraint:positive_price ← constraint "positive_price"
logic:constraint:max_unpaid    ← constraint "max_unpaid"
```

This means you can safely share one `StorageAdapter` instance between the Logic layer and other parts of your application (e.g., GenServer persistence) — the `logic:` prefix avoids collisions.

## Complete Example: Persistent Logic Setup

```typescript
import { Store } from '@hamicek/noex-store';
import { MemoryAdapter } from '@hamicek/noex';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'persistence-demo' });
  const adapter = new MemoryAdapter();

  // First run — define everything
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

  await logic.defineView({
    name: 'profitableProducts',
    from: { p: 'products' },
    where: { 'p.margin': { $gt: 0 } },
    select: { id: 'p.id', name: 'p.name', margin: 'p.margin' },
  });

  await logic.defineConstraint({
    name: 'positive_price',
    on: 'products',
    expr: { $gt: ['$price', 0] },
    message: 'Price must be positive',
  });

  // Check what's persisted
  const keys = await adapter.listKeys('logic:');
  console.log(keys);
  // [
  //   'logic:computed:products',
  //   'logic:view:profitableProducts',
  //   'logic:constraint:positive_price'
  // ]

  // Drop one
  await logic.dropView('profitableProducts');

  const keysAfter = await adapter.listKeys('logic:');
  console.log(keysAfter);
  // [
  //   'logic:computed:products',
  //   'logic:constraint:positive_price'
  // ]

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

You have a `FileAdapter` at `/tmp/my-app-logic`. Write code that:

1. Creates a `Logic` instance with persistence
2. Defines a computed field `totalPrice` on an `orders` bucket (`qty * unitPrice`)
3. Defines a constraint `positive_qty` (quantity must be > 0)
4. Verifies that both are persisted by listing keys
5. Drops the constraint
6. Verifies it's gone from persistence

<details>
<summary>Solution</summary>

```typescript
import { Store } from '@hamicek/noex-store';
import { FileAdapter } from '@hamicek/noex';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'exercise' });
  const adapter = new FileAdapter({ directory: '/tmp/my-app-logic' });
  const logic = await Logic.start({ store, persistence: adapter });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      qty:       { type: 'number', required: true },
      unitPrice: { type: 'number', required: true },
    },
  });

  // 1. Define computed field
  await logic.defineComputed('orders', {
    totalPrice: {
      depends: ['qty', 'unitPrice'],
      expr: { $multiply: ['$qty', '$unitPrice'] },
    },
  });

  // 2. Define constraint
  await logic.defineConstraint({
    name: 'positive_qty',
    on: 'orders',
    expr: { $gt: ['$qty', 0] },
    message: 'Quantity must be positive',
  });

  // 3. Verify persistence
  const keys = await adapter.listKeys('logic:');
  console.log(keys);
  // ['logic:computed:orders', 'logic:constraint:positive_qty']

  // 4. Drop constraint
  await logic.dropConstraint('positive_qty');

  // 5. Verify removal
  const keysAfter = await adapter.listKeys('logic:');
  console.log(keysAfter);
  // ['logic:computed:orders']

  await logic.destroy();
  await store.stop();
}

main();
```

**Key points:**

- The adapter is passed to `Logic.start()`, not to individual `define*()` calls
- Persistence is fully automatic — you don't call `save()` yourself
- `listKeys('logic:')` returns all logic-related keys regardless of type
- `dropConstraint()` removes from both memory and storage

</details>

## Summary

- Pass a `StorageAdapter` to `Logic.start({ store, persistence: adapter })` to enable persistence
- Every `define*()` call automatically saves the definition under a prefixed key
- Every `drop*()` call automatically deletes the persisted entry
- Key format: `logic:computed:{bucket}`, `logic:view:{name}`, `logic:constraint:{name}`
- Definitions are wrapped in a `PersistedState` envelope with `persistedAt`, `serverId`, and `schemaVersion`
- Any `StorageAdapter` works: `MemoryAdapter`, `FileAdapter`, `SQLiteAdapter`, or custom

## API Reference

- [Logic](../../reference/logic.md) — `Logic.start()`, `LogicConfig`
- [Persistence types](../../reference/persistence.md) — `StorageAdapter`, `PersistedState`

---

Next: [Restore on Start](./02-restore-on-start.md)
