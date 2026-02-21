# Obnova při startu

Když je `Logic.start()` zavolán s adaptérem perzistence, automaticky načte všechny dříve uložené definice. To znamená, že vaše vypočítané položky, pohledy a integritní omezení se vrátí bez jakékoli ruční redefinice. Pořadí obnovy je pečlivě zvoleno pro zachování konzistence systému.

## Co se naučíte

- Pořadí obnovy a proč na něm záleží
- Jak `Logic.start()` přehrává uložené definice
- Co se stane, když se definice nepodaří načíst
- Jak v testech simulovat restart

## Pořadí obnovy

Když `Logic.start()` najde adaptér s existujícími klíči, obnovuje definice v tomto pořadí:

```text
  Logic.start({ store, persistence: adapter })
      │
      ├─ 1. Načtení integritních omezení   ← validace aktivní okamžitě
      │     adapter.listKeys('logic:constraint:')
      │     for each: define(constraint)
      │
      ├─ 2. Načtení vypočítaných položek    ← přepočet existujících záznamů
      │     adapter.listKeys('logic:computed:')
      │     for each: define(config)
      │
      └─ 3. Načtení pohledů                 ← mohou odkazovat na vypočítané hodnoty
            adapter.listKeys('logic:view:')
            for each: define(definition)
```

Toto pořadí je záměrné:

| Krok | Typ | Proč první/poslední |
|------|-----|---------------------|
| 1 | Integritní omezení | Validace musí být aktivní dříve, než vypočítané položky spustí mutace (aktualizace). Pokud přepočet vypočítané položky vytvoří neplatnou hodnotu, integritní omezení ji zachytí. |
| 2 | Vypočítané položky | Vypočítané položky přepočítají existující záznamy při definici. To se musí stát před materializací pohledů, aby pohledy viděly vypočítané hodnoty. |
| 3 | Pohledy | Pohledy mohou odkazovat na hodnoty vypočítaných položek ve svých `select` nebo `where`. Mohou také odkazovat na jiné pohledy (`@viewName`), proto se načítají jako poslední. |

## Jak obnova vypadá

Z pohledu volajícího vrací `Logic.start()` plně inicializovanou instanci:

```typescript
import { Store } from '@hamicek/noex-store';
import { MemoryAdapter } from '@hamicek/noex';
import { Logic } from '@hamicek/noex-logic';

// --- První spuštění: definice všeho ---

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

// --- Druhé spuštění: vše se obnoví automaticky ---

const logic2 = await Logic.start({ store, persistence: adapter });

// Integritní omezení je již aktivní
logic2.validateRecord('products', { id: '1', name: 'X', price: 10, cost: 5 }, 'insert');
// ✓ projde — integritní omezení obnoveno

// Vypočítaná položka je již definována
const computed = logic2.getComputed('products');
console.log(computed?.fields.margin.expr);
// { $subtract: ['$price', '$cost'] }

// Vložení záznamu — marže se automaticky vypočítá
await store.bucket('products').insert({ id: '1', name: 'Widget', price: 100, cost: 60 });
await logic2.settle();

const product = await store.bucket('products').get('1');
console.log(product.margin); // 40

await logic2.destroy();
await store.stop();
```

## Zpracování chyb během obnovy

Pokud se definici nepodaří načíst (např. odkazovaný bucket již neexistuje nebo pohled odkazuje na smazaný pohled), chyba se propaguje z `Logic.start()`:

```typescript
try {
  const logic = await Logic.start({ store, persistence: adapter });
} catch (err) {
  console.error('Nepodařilo se obnovit definice logiky:', err);
  // Rozhodněte se: opravit data, vyčistit adaptér nebo spustit bez perzistence
}
```

Časté scénáře selhání:

| Scénář | Chyba | Řešení |
|--------|-------|--------|
| Pohled odkazuje na bucket, který již neexistuje | Pohled se materializuje s prázdnými výsledky | Obvykle neškodné — definujte bucket před `Logic.start()` |
| Pohled odkazuje na jiný pohled, který byl zrušen | `ViewError: Referenced view "X" not found` | Smažte zastaralý klíč pohledu z adaptéru |
| Vypočítaná položka na chybějícím bucketu | Vypočítaná položka se přihlásí k událostem (žádná chyba) | Neškodné — přepočet se spustí, když se bucket vytvoří |

Pro vyčištění všech definic logiky z adaptéru:

```typescript
const keys = await adapter.listKeys('logic:');
for (const key of keys) {
  await adapter.delete(key);
}
```

## Testování obnovy po restartu

Běžný testovací vzor simuluje restart zničením a opětovným vytvořením instance Logic se stejným adaptérem:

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
    // První spuštění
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

    // Druhé spuštění — žádný defineComputed() není potřeba!
    const logic2 = await Logic.start({ store, persistence: adapter });

    // Existující záznam stále má svou vypočítanou hodnotu
    const item2 = await store.bucket('items').get('1');
    expect(item2.totalPrice).toBe(30);

    // Nové inserty také získají vypočítané hodnoty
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

    // Druhé spuštění
    const logic2 = await Logic.start({ store, persistence: adapter });

    // Integritní omezení je aktivní
    expect(() =>
      logic2.validateRecord('items', { id: '1', qty: -1, unitPrice: 10 }, 'insert'),
    ).toThrow('Quantity must be positive');

    await logic2.destroy();
  });
});
```

## Cvičení

Napište test, který:

1. Vytvoří instanci Logic s `MemoryAdapter`
2. Definuje reaktivní pohled `expensiveItems` (položky kde `unitPrice > 50`)
3. Vloží dvě položky (jednu drahou, jednu levnou)
4. Zničí instanci Logic
5. Vytvoří novou instanci Logic se stejným adaptérem
6. Ověří, že pohled je obnovený a dotazovatelný
7. Vloží další drahou položku a ověří, že se objeví v pohledu

<details>
<summary>Řešení</summary>

```typescript
it('restores reactive views after restart', async () => {
  // První spuštění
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

  // Druhé spuštění
  const logic2 = await Logic.start({ store, persistence: adapter });
  await logic2.settle();

  // Pohled je obnovený s existujícími daty
  expect(logic2.queryView('expensiveItems')).toEqual([
    { id: '1', unitPrice: 100 },
  ]);

  // Nová data také fungují
  await store.bucket('items').insert({ id: '3', qty: 2, unitPrice: 75 });
  await logic2.settle();

  expect(logic2.queryView('expensiveItems')).toEqual([
    { id: '1', unitPrice: 100 },
    { id: '3', unitPrice: 75 },
  ]);

  await logic2.destroy();
});
```

**Klíčové body:**

- Stejná instance `adapter` se používá napříč oběma instancemi Logic
- Po druhém `Logic.start()` je definice pohledu načtena z adaptéru
- Pohled se re-materializuje z aktuálních dat store při startu
- Reaktivní odběry se obnoví automaticky
- Nové inserty fungují přesně tak, jako by pohled nikdy nebyl zničen

</details>

## Shrnutí

- `Logic.start()` automaticky obnovuje definice, pokud je poskytnuta perzistence
- Pořadí obnovy: **integritní omezení** (krok 1) -> **vypočítané položky** (krok 2) -> **pohledy** (krok 3)
- Integritní omezení se načítají první, aby validace byla aktivní před přepočty vypočítaných položek
- Pohledy se načítají jako poslední, protože mohou záviset na vypočítaných hodnotách nebo jiných pohledech
- Chyby během obnovy se propagují z `Logic.start()` — zachyťte je pomocí try/catch
- Obnovu po restartu testujte zničením a opětovným vytvořením Logic se stejným adaptérem

## Reference API

- [Logic](../../reference/logic.md) — `Logic.start()`, `Logic.destroy()`
- [Typy perzistence](../../reference/persistence.md) — `StorageAdapter`

---

Další: [Tok dat](../11-architektura/01-tok-dat.md)
