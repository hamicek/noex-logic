# Ukládání definic

Když se vaše aplikace restartuje, všechny definice logiky v paměti (vypočítané položky, pohledy, integritní omezení) se ztratí. Museli byste volat `defineComputed()`, `defineView()` a `defineConstraint()` znovu při každém spuštění. S perzistencí se definice automaticky ukládají, když je vytvoříte, a mažou, když je zrušíte — takže restart vše obnoví.

## Co se naučíte

- Jak aktivovat perzistenci pomocí volby `persistence` v `Logic.start()`
- Co se automaticky děje, když zavoláte `defineComputed()`, `defineView()` nebo `defineConstraint()`
- Jak prefixy klíčů organizují definice v úložišti
- Jak metody `drop*()` uklízejí perzistentní data

## Aktivace perzistence

Předejte `StorageAdapter` do `Logic.start()`:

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

Jakákoli implementace `StorageAdapter` funguje — `MemoryAdapter` (pro testování), `FileAdapter`, `SQLiteAdapter` nebo vlastní backend. Vrstva Logic z adaptéru používá pouze tři operace: `save()`, `load()`, `delete()` a `listKeys()`.

Bez `persistence` funguje Logic identicky, ale nic nepřežije restart.

## Automatické uložení při definici

Každé volání `define*()` perzistuje definici okamžitě poté, co vstoupí v platnost:

```text
  logic.defineComputed('orders', fields)
      │
      ├─► ComputedManager.define()    ← registrace v paměti
      │
      └─► LogicPersistence.save()     ← zápis do adaptéru
              key: "logic:computed:orders"
              value: { bucket: 'orders', fields: { ... } }
```

Stejný vzor platí pro všechny tři typy definic:

| Metoda | Klíč perzistence | Uložená hodnota |
|--------|-----------------|-----------------|
| `defineComputed(bucket, fields)` | `logic:computed:{bucket}` | `ComputedFieldsConfig` |
| `defineView(definition)` | `logic:view:{name}` | `DerivedViewDefinition` |
| `defineConstraint(constraint)` | `logic:constraint:{name}` | `ConstraintDefinition` |

Každý záznam je obalen v obálce `PersistedState` s metadaty:

```typescript
{
  state: { /* samotná definice */ },
  metadata: {
    persistedAt: 1708534200000,  // Date.now()
    serverId: 'noex-logic',
    schemaVersion: 1,
  }
}
```

## Automatické smazání při zrušení

Když zrušíte definici, perzistentní záznam se smaže:

```typescript
// Odstraní z paměti I z úložiště
await logic.dropComputed('orders');
// → adapter.delete('logic:computed:orders')

await logic.dropView('activeOrders');
// → adapter.delete('logic:view:activeOrders')

await logic.dropConstraint('positive_price');
// → adapter.delete('logic:constraint:positive_price')
```

Pokud definice neexistovala, `drop*()` vrátí `false` a žádné smazání se neprovede.

## Schéma prefixů klíčů

Všechny definice logiky sdílejí prostor klíčů adaptéru pomocí odlišných prefixů:

```text
logic:computed:orders          ← vypočítané položky pro bucket "orders"
logic:computed:products        ← vypočítané položky pro bucket "products"
logic:view:activeOrders        ← odvozený pohled "activeOrders"
logic:view:monthlySummary      ← odvozený pohled "monthlySummary"
logic:constraint:positive_price ← integritní omezení "positive_price"
logic:constraint:max_unpaid    ← integritní omezení "max_unpaid"
```

To znamená, že můžete bezpečně sdílet jednu instanci `StorageAdapter` mezi vrstvou Logic a dalšími částmi vaší aplikace (např. perzistence GenServeru) — prefix `logic:` zabrání kolizím.

## Kompletní příklad: Perzistentní nastavení logiky

```typescript
import { Store } from '@hamicek/noex-store';
import { MemoryAdapter } from '@hamicek/noex';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'persistence-demo' });
  const adapter = new MemoryAdapter();

  // První spuštění — definice všeho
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

  // Kontrola, co je perzistováno
  const keys = await adapter.listKeys('logic:');
  console.log(keys);
  // [
  //   'logic:computed:products',
  //   'logic:view:profitableProducts',
  //   'logic:constraint:positive_price'
  // ]

  // Zrušení jednoho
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

## Cvičení

Máte `FileAdapter` na cestě `/tmp/my-app-logic`. Napište kód, který:

1. Vytvoří instanci `Logic` s perzistencí
2. Definuje vypočítanou položku `totalPrice` na bucketu `orders` (`qty * unitPrice`)
3. Definuje integritní omezení `positive_qty` (množství musí být > 0)
4. Ověří, že obojí je perzistováno výpisem klíčů
5. Zruší integritní omezení
6. Ověří, že je z perzistence odstraněno

<details>
<summary>Řešení</summary>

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

  // 1. Definice vypočítané položky
  await logic.defineComputed('orders', {
    totalPrice: {
      depends: ['qty', 'unitPrice'],
      expr: { $multiply: ['$qty', '$unitPrice'] },
    },
  });

  // 2. Definice integritního omezení
  await logic.defineConstraint({
    name: 'positive_qty',
    on: 'orders',
    expr: { $gt: ['$qty', 0] },
    message: 'Quantity must be positive',
  });

  // 3. Ověření perzistence
  const keys = await adapter.listKeys('logic:');
  console.log(keys);
  // ['logic:computed:orders', 'logic:constraint:positive_qty']

  // 4. Zrušení integritního omezení
  await logic.dropConstraint('positive_qty');

  // 5. Ověření odstranění
  const keysAfter = await adapter.listKeys('logic:');
  console.log(keysAfter);
  // ['logic:computed:orders']

  await logic.destroy();
  await store.stop();
}

main();
```

**Klíčové body:**

- Adaptér se předává do `Logic.start()`, nikoli do jednotlivých volání `define*()`
- Perzistence je plně automatická — sami nevoláte `save()`
- `listKeys('logic:')` vrátí všechny klíče spojené s logikou bez ohledu na typ
- `dropConstraint()` odstraní z paměti i z úložiště

</details>

## Shrnutí

- Předejte `StorageAdapter` do `Logic.start({ store, persistence: adapter })` pro aktivaci perzistence
- Každé volání `define*()` automaticky uloží definici pod prefixovaný klíč
- Každé volání `drop*()` automaticky smaže perzistentní záznam
- Formát klíčů: `logic:computed:{bucket}`, `logic:view:{name}`, `logic:constraint:{name}`
- Definice jsou obaleny v obálce `PersistedState` s `persistedAt`, `serverId` a `schemaVersion`
- Jakýkoli `StorageAdapter` funguje: `MemoryAdapter`, `FileAdapter`, `SQLiteAdapter` nebo vlastní

## Reference API

- [Logic](../../reference/logic.md) — `Logic.start()`, `LogicConfig`
- [Typy perzistence](../../reference/persistence.md) — `StorageAdapter`, `PersistedState`

---

Další: [Obnova při startu](./02-obnova-pri-startu.md)
