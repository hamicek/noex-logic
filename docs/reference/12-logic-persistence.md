# Logic Persistence

> Handles persistence of logic definitions (computed fields, derived views, integrity constraints) via a pluggable `StorageAdapter` — definitions survive restarts and are automatically restored in the correct order.

## Import

```typescript
import { LogicPersistence } from '@hamicek/noex-logic';
```

> **Note:** You typically don't interact with `LogicPersistence` directly. Pass a `StorageAdapter` to [`Logic.start()`](./01-logic.md) via the `persistence` config option and all save/load/delete operations happen automatically.

## Constructor

```typescript
new LogicPersistence(adapter: StorageAdapter)
```

Creates a new `LogicPersistence` instance backed by the given storage adapter.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| adapter | [`StorageAdapter`](#storageadapter) | yes | Storage backend for reading and writing definitions |

**Example:**

```typescript
import { LogicPersistence } from '@hamicek/noex-logic';
import { MemoryStorageAdapter } from '@hamicek/noex';

const adapter = new MemoryStorageAdapter();
const persistence = new LogicPersistence(adapter);
```

---

## Instance Methods

### persistence.saveComputed()

```typescript
async saveComputed(config: ComputedFieldsConfig): Promise<void>
```

Saves a computed fields configuration. The storage key is `logic:computed:{bucket}`.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| config | [`ComputedFieldsConfig`](./05-computed-manager.md#computedfieldsconfig) | yes | Computed fields configuration to save |

**Returns:** `Promise<void>`

**Example:**

```typescript
await persistence.saveComputed({
  bucket: 'orders',
  fields: {
    total: {
      depends: ['quantity', 'unitPrice'],
      expr: { $multiply: ['$quantity', '$unitPrice'] },
    },
  },
});
```

---

### persistence.deleteComputed()

```typescript
async deleteComputed(bucket: string): Promise<boolean>
```

Deletes the persisted computed fields configuration for a bucket.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| bucket | `string` | yes | Bucket name whose computed fields config to delete |

**Returns:** `Promise<boolean>` — `true` if the entry existed and was deleted, `false` otherwise

**Example:**

```typescript
const deleted = await persistence.deleteComputed('orders');
// true — persisted config removed
```

---

### persistence.loadAllComputed()

```typescript
async loadAllComputed(): Promise<ComputedFieldsConfig[]>
```

Loads all persisted computed field configurations. Lists all keys with the `logic:computed:` prefix and loads each one.

**Returns:** `Promise<ComputedFieldsConfig[]>` — array of all saved configurations (empty array if none)

**Example:**

```typescript
const configs = await persistence.loadAllComputed();
for (const config of configs) {
  console.log(config.bucket, Object.keys(config.fields));
}
```

---

### persistence.saveView()

```typescript
async saveView(definition: DerivedViewDefinition): Promise<void>
```

Saves a derived view definition. The storage key is `logic:view:{name}`.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| definition | [`DerivedViewDefinition`](./07-view-manager.md#derivedviewdefinition) | yes | View definition to save |

**Returns:** `Promise<void>`

**Example:**

```typescript
await persistence.saveView({
  name: 'order-totals',
  from: { o: 'orders' },
  select: { orderId: '$o.id', total: '$o.total' },
});
```

---

### persistence.deleteView()

```typescript
async deleteView(name: string): Promise<boolean>
```

Deletes a persisted view definition by name.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | View name to delete |

**Returns:** `Promise<boolean>` — `true` if the entry existed and was deleted, `false` otherwise

**Example:**

```typescript
const deleted = await persistence.deleteView('order-totals');
// true — persisted definition removed
```

---

### persistence.loadAllViews()

```typescript
async loadAllViews(): Promise<DerivedViewDefinition[]>
```

Loads all persisted derived view definitions. Lists all keys with the `logic:view:` prefix and loads each one.

**Returns:** `Promise<DerivedViewDefinition[]>` — array of all saved definitions (empty array if none)

**Example:**

```typescript
const views = await persistence.loadAllViews();
for (const view of views) {
  console.log(view.name, Object.keys(view.from));
}
```

---

### persistence.saveConstraint()

```typescript
async saveConstraint(definition: ConstraintDefinition): Promise<void>
```

Saves a constraint definition. The storage key is `logic:constraint:{name}`.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| definition | [`ConstraintDefinition`](./11-constraint-manager.md#constraintdefinition) | yes | Constraint definition to save |

**Returns:** `Promise<void>`

**Example:**

```typescript
await persistence.saveConstraint({
  name: 'positive-price',
  on: 'products',
  expr: { $gt: ['$price', 0] },
  message: 'Price must be positive',
});
```

---

### persistence.deleteConstraint()

```typescript
async deleteConstraint(name: string): Promise<boolean>
```

Deletes a persisted constraint definition by name.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| name | `string` | yes | Constraint name to delete |

**Returns:** `Promise<boolean>` — `true` if the entry existed and was deleted, `false` otherwise

**Example:**

```typescript
const deleted = await persistence.deleteConstraint('positive-price');
// true — persisted definition removed
```

---

### persistence.loadAllConstraints()

```typescript
async loadAllConstraints(): Promise<ConstraintDefinition[]>
```

Loads all persisted constraint definitions. Lists all keys with the `logic:constraint:` prefix and loads each one.

**Returns:** `Promise<ConstraintDefinition[]>` — array of all saved definitions (empty array if none)

**Example:**

```typescript
const constraints = await persistence.loadAllConstraints();
for (const constraint of constraints) {
  console.log(constraint.name, constraint.on);
}
```

---

## Key Prefixes

All keys written by `LogicPersistence` are namespaced with a prefix to avoid collisions in the shared storage adapter:

| Prefix | Keyed By | Example Key |
|--------|----------|-------------|
| `logic:computed:` | bucket name | `logic:computed:orders` |
| `logic:view:` | view name | `logic:view:order-totals` |
| `logic:constraint:` | constraint name | `logic:constraint:positive-price` |

---

## Metadata Envelope

Every save wraps the definition in a [`PersistedState<T>`](#persistedstate) envelope before writing to the adapter:

```typescript
{
  state: { /* the actual definition */ },
  metadata: {
    persistedAt: 1708531200000,   // Date.now() at save time
    serverId: 'noex-logic',       // constant identifier
    schemaVersion: 1,             // for future migrations
  },
}
```

When loading, only the `.state` property is extracted and returned — the metadata envelope is transparent to callers.

---

## Restore Order

When [`Logic.start()`](./01-logic.md) receives a `persistence` adapter, it calls the `loadAll*` methods in a specific order:

1. **Constraints first** — ensures validation is active before any mutations
2. **Computed fields** — may trigger recomputation on existing records
3. **Views last** — may reference computed field values

This ordering prevents invalid states during restoration. For example, if a constraint requires positive prices and a computed field recalculates totals, the constraint is registered before the recomputation triggers any store updates.

---

## Integration with Logic

You don't need to use `LogicPersistence` directly. The [`Logic`](./01-logic.md) class manages persistence transparently:

```typescript
import { Logic } from '@hamicek/noex-logic';
import { MemoryStorageAdapter } from '@hamicek/noex';

const logic = await Logic.start({
  store,
  persistence: new MemoryStorageAdapter(),
});

// Definitions are automatically persisted on define/drop:
await logic.defineComputed('orders', { /* ... */ });  // → saves
await logic.dropComputed('orders');                    // → deletes
await logic.defineView({ /* ... */ });                 // → saves
await logic.dropView('my-view');                       // → deletes
await logic.defineConstraint({ /* ... */ });           // → saves
await logic.dropConstraint('my-constraint');           // → deletes
```

If `persistence` is omitted from the config, all definitions live only in memory and are lost on restart.

---

## Types

### StorageAdapter

Pluggable storage backend interface (from `@hamicek/noex`).

```typescript
interface StorageAdapter {
  save(key: PersistenceKey, data: PersistedState<unknown>): Promise<void>;
  load<T>(key: PersistenceKey): Promise<PersistedState<T> | undefined>;
  delete(key: PersistenceKey): Promise<boolean>;
  exists(key: PersistenceKey): Promise<boolean>;
  listKeys(prefix?: string): Promise<readonly PersistenceKey[]>;
  cleanup?(maxAgeMs: number): Promise<number>;
  close?(): Promise<void>;
}
```

| Method | Description |
|--------|-------------|
| `save(key, data)` | Persists state under the given key |
| `load<T>(key)` | Loads persisted state by key, returns `undefined` if not found |
| `delete(key)` | Deletes state by key, returns `true` if deleted |
| `exists(key)` | Checks if state exists for the key |
| `listKeys(prefix?)` | Lists all keys, optionally filtered by prefix |
| `cleanup?(maxAgeMs)` | Optional — removes entries older than `maxAgeMs` |
| `close?()` | Optional — cleanup when adapter is no longer needed |

`LogicPersistence` uses `save`, `load`, `delete`, and `listKeys`. The `exists`, `cleanup`, and `close` methods are not called by `LogicPersistence` directly.

---

### PersistedState

Container for persisted state with metadata (from `@hamicek/noex`).

```typescript
interface PersistedState<T> {
  readonly state: T;
  readonly metadata: StateMetadata;
}

interface StateMetadata {
  readonly persistedAt: number;
  readonly serverId: string;
  readonly serverName?: string;
  readonly schemaVersion: number;
  readonly checksum?: string;
}
```

| Property | Type | Description |
|----------|------|-------------|
| `state` | `T` | The actual definition data |
| `metadata.persistedAt` | `number` | Unix timestamp (ms) when the state was saved |
| `metadata.serverId` | `string` | Always `'noex-logic'` for logic persistence |
| `metadata.serverName` | `string?` | Not used by `LogicPersistence` |
| `metadata.schemaVersion` | `number` | Currently `1` — for future migration support |
| `metadata.checksum` | `string?` | Not used by `LogicPersistence` |

---

### PersistenceKey

```typescript
type PersistenceKey = string;
```

A string key used to identify persisted entries. `LogicPersistence` constructs keys by combining a prefix with the bucket or definition name (e.g., `'logic:computed:orders'`).

---

## See Also

- [Logic](./01-logic.md) — `Logic.start({ persistence })` config and automatic save/restore
- [Computed Manager](./05-computed-manager.md) — `ComputedFieldsConfig` type
- [View Manager](./07-view-manager.md) — `DerivedViewDefinition` type
- [Constraint Manager](./11-constraint-manager.md) — `ConstraintDefinition` type
- **Source:** [`src/logic-persistence.ts`](../../src/logic-persistence.ts)
