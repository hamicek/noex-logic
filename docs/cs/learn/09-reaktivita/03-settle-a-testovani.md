# Settle a testování

Reaktivní pohledy se aktualizují asynchronně — mutace store spustí události, které spustí obnovení pohledů, které spustí callbacky odběratelů. Ale v testech potřebujete deterministické výsledky: zmutovat data, pak ověřit, že pohled změnu reflektuje. Právě k tomu slouží `settle()`.

## Co se naučíte

- Co dělá `logic.settle()` a proč je důležitý
- Vzor mutace -> settle -> assert
- Jak `settle()` souvisí se `store.settle()`
- Psaní spolehlivých testů pro vypočítané položky a reaktivní pohledy
- Časté testovací nástrahy a jak se jim vyhnout

## Co dělá settle()

`logic.settle()` čeká, až se dokončí **veškerá** čekající asynchronní práce:

1. **Události store** — všechny události ve frontě jsou zpracovány
2. **Přepočty vypočítaných položek** — všechny čekající aktualizace vypočítaných položek dokončeny
3. **Obnovení pohledů** — všechny probíhající re-materializace pohledů dokončeny

```text
  store.insert()
       │
       ▼
  ┌──────────────┐
  │ Událost store │  (async)
  └──────────────┘
       │
       ├──────────────────────┐
       ▼                      ▼
  ┌──────────────┐    ┌──────────────┐
  │ Přepočet     │    │ Obnovení     │
  │ vypočítaných │    │ pohledu      │   (další async práce)
  │ položek      │    │              │
  └──────────────┘    └──────────────┘
       │                      │
       ▼                      ▼
  ┌──────────────────────────────────┐
  │  logic.settle()                   │
  │  Čeká, dokud VŠECHNO výše       │
  │  není hotovo.                    │
  └──────────────────────────────────┘
       │
       ▼
  Bezpečné pro assert ✓
```

### Interní fungování settle()

Interně `settle()` opakuje smyčku, dokud není veškerá práce hotova:

1. Čeká na `store.settle()` (všechny události store zpracovány)
2. Čeká na všechny probíhající přepočty vypočítaných položek
3. Čeká na `store.settle()` znovu (přepočty mohly spustit další události)
4. Čeká na všechny probíhající obnovení pohledů
5. Opakuje, pokud se během čekání objevila nová práce

Tím je zajištěn **klidový stav** — žádná čekající práce jakéhokoli druhu.

## Vzor mutace -> settle -> assert

Toto je základní vzor pro testování reaktivního chování:

```typescript
// 1. Mutace
await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

// 2. Settle
await logic.settle();

// 3. Assert
const results = logic.queryView('paidOrders');
expect(results).toEqual([{ id: '1', total: 100 }]);
```

**Vždy** zavolejte `settle()` mezi mutací a assertem. Bez něj pohled nemusí být ještě obnovený.

## settle() vs. store.settle()

| Metoda | Čeká na |
|--------|---------|
| `store.settle()` | Pouze frontu událostí store |
| `logic.settle()` | Události store + přepočty vypočítaných položek + obnovení pohledů |

Pokud použijete pouze `store.settle()`, vypočítané položky a pohledy mohou být stále uprostřed aktualizace. Při práci s vrstvou Logic vždy používejte `logic.settle()`.

## Testování vypočítaných položek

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
    await logic.settle();  // ← nezbytné!

    const item = await store.bucket('items').get('1');
    expect(item.totalPrice).toBe(30);
  });

  it('recomputes totalPrice on update', async () => {
    await store.bucket('items').insert({ id: '1', qty: 3, unitPrice: 10 });
    await logic.settle();

    await store.bucket('items').update('1', { id: '1', qty: 5, unitPrice: 10 });
    await logic.settle();  // ← settle znovu po aktualizaci

    const item = await store.bucket('items').get('1');
    expect(item.totalPrice).toBe(50);
  });
});
```

## Testování reaktivních pohledů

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

    // Další insert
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

## Testování odběrů

Při testování callbacků odběratelů nastavte odběr **před** mutací:

```typescript
it('notifies subscribers on change', async () => {
  await logic.defineView({
    name: 'allOrders',
    from: { o: 'orders' },
    select: { id: 'o.id', total: 'o.total' },
    reactive: true,
  });

  // Nastavte listener PŘED mutací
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

## Časté nástrahy

### 1. Zapomenutí na settle()

```typescript
// ✗ Špatně — pohled se ještě nemusel obnovit
await store.bucket('orders').insert(order);
const results = logic.queryView('myView');  // může být zastaralý!

// ✓ Správně
await store.bucket('orders').insert(order);
await logic.settle();
const results = logic.queryView('myView');  // zaručeně aktuální
```

### 2. Použití store.settle() místo logic.settle()

```typescript
// ✗ Špatně — vypočítané položky a pohledy se mohou stále aktualizovat
await store.bucket('items').insert(item);
await store.settle();  // čeká jen na události store
expect(item.totalPrice).toBe(50);  // nemusí být ještě vypočítané!

// ✓ Správně
await store.bucket('items').insert(item);
await logic.settle();  // čeká na vše
```

### 3. Nastavení odběratele po mutaci

```typescript
// ✗ Špatně — callback se pro tuto mutaci nezavolá
await store.bucket('orders').insert(order);
const received: any[] = [];
logic.subscribeView('myView', (data) => received.push(data));
await logic.settle();
// received je stále prázdné!

// ✓ Správně — nejdřív se přihlaste k odběru, pak mutujte
const received: any[] = [];
logic.subscribeView('myView', (data) => received.push(data));
await store.bucket('orders').insert(order);
await logic.settle();
// received obsahuje aktualizaci
```

## Kompletní příklad: Testovací sada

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

    // Snížení skladu → hodnota klesne pod práh
    await store.bucket('products').update('1', {
      id: '1', name: 'Widget', price: 10, stock: 5,
    });
    await logic.settle();

    // value = 10 * 5 = 50, ne > 500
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

## Cvičení

Napište test, který:

1. Definuje vypočítanou položku `margin` na bucketu `products`: `margin = price - cost`
2. Definuje reaktivní pohled `profitableProducts`, který zobrazuje produkty kde `margin > 0`
3. Přihlásí se k odběru pohledu
4. Vloží produkt s `price: 100, cost: 80` (margin = 20, ziskový)
5. Vloží produkt s `price: 50, cost: 60` (margin = -10, neziskový)
6. Ověří, že pohled obsahuje pouze první produkt
7. Ověří, že se callback odběru zavolal (se ziskovým produktem)

<details>
<summary>Řešení</summary>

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

  // Pohled zobrazuje pouze ziskový produkt
  expect(logic.queryView('profitableProducts')).toEqual([
    { id: 'p1', name: 'Widget', margin: 20 },
  ]);

  // Odběr byl zavolán alespoň jednou
  expect(received.length).toBeGreaterThan(0);
  const lastUpdate = received[received.length - 1]!;
  expect(lastUpdate).toEqual([
    { id: 'p1', name: 'Widget', margin: 20 },
  ]);

  unsubscribe();
});
```

**Klíčové body:**

- `settle()` po každé mutaci zajistí, že vypočítané položky a pohledy jsou aktuální
- Přihlaste se k odběru **před** vkládáním, aby callback zachytil aktualizace
- Druhý produkt (záporná marže) se v pohledu neobjeví
- Zkontrolujte `received.length` pro ověření, že se callback zavolal

</details>

## Shrnutí

- **`logic.settle()`** čeká na veškerou async práci: události store, přepočty vypočítaných položek a obnovení pohledů
- V testech vždy dodržujte vzor **mutace -> settle -> assert**
- Při testování funkcí vrstvy Logic používejte `logic.settle()`, nikoli `store.settle()`
- Nastavte odběratele **před** mutacemi, aby zachytili aktualizace
- `settle()` interně opakuje smyčku do klidového stavu — žádná čekající práce jakéhokoli druhu
- Úklid provádějte pomocí `logic.destroy()` a `store.stop()` v `afterEach`

## Reference API

- [Logic](../../reference/logic.md) — `Logic.settle()`, `Logic.destroy()`
- [Odvozené pohledy](../../reference/derived-views.md) — `subscribeView()`, `queryView()`

---

Další: [Ukládání definic](../10-perzistence/01-ukladani-definic.md)
