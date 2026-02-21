# Odběr a odhlášení

Reaktivní pohledy se obnovují automaticky, ale jak **zjistíte**, že se výsledky změnily? Přihlášením se k odběru pohledu získáte callback, který se zavolá pokaždé, když se pohled re-materializuje. To je základ pro budování real-time UI, push notifikací a živých dashboardů.

## Co se naučíte

- Jak `subscribeView()` registruje callback pro aktualizace pohledu
- Proč `subscribeView()` NEVOLÁ callback s počátečními daty
- Jak získat počáteční data společně s odběrem
- Jak se odhlásit a provést úklid
- Jak funguje více odběratelů

## Přihlášení k odběru pohledu

Použijte `logic.subscribeView()` k registraci callbacku:

```typescript
const unsubscribe = logic.subscribeView('activeOrders', (data) => {
  console.log('Pohled aktualizován:', data.length, 'záznamů');
});
```

- **`data`** je kompletní pole výsledků pohledu (ne delta)
- Callback se zavolá **po** každé re-materializaci (insert, update nebo delete na zdrojových datech)
- Vrací **synchronní funkci pro odhlášení** — zavolejte ji pro zastavení příjmu aktualizací

## Vzor pro počáteční data

`subscribeView()` **NEVOLÁ** callback s aktuálními výsledky. Počáteční data musíte načíst zvlášť pomocí `queryView()`:

```typescript
// ✗ Špatně — přijdete o počáteční data
logic.subscribeView('activeOrders', (data) => {
  renderDashboard(data);
});

// ✓ Správně — získejte počáteční data, pak se přihlaste k odběru
const initial = logic.queryView('activeOrders');
renderDashboard(initial);

const unsubscribe = logic.subscribeView('activeOrders', (data) => {
  renderDashboard(data);
});
```

Toto oddělení je záměrné: dává vám kontrolu nad tím, kdy a jak zpracujete počáteční snímek versus inkrementální aktualizace.

## Odhlášení

Funkce vrácená `subscribeView()` je synchronní — zavolejte ji přímo:

```typescript
const unsubscribe = logic.subscribeView('myView', callback);

// Později, když už nepotřebujete aktualizace:
unsubscribe();  // synchronní, bez await
```

Po odhlášení se callback již nebude volat. Pokud pohled nemá žádné další odběratele, stále se obnovuje (dokud je `reactive: true`) — výsledky se jen nikam neposílají.

## Více odběratelů

Pohled může mít více odběratelů. Každý dostává stejná data nezávisle:

```typescript
const unsub1 = logic.subscribeView('dashboard', (data) => {
  updateUI(data);
});

const unsub2 = logic.subscribeView('dashboard', (data) => {
  logToAnalytics(data);
});

// Odhlášení nezávisle
unsub1();  // UI přestane aktualizovat, analytika pokračuje
```

## Kompletní příklad: Real-time feed objednávek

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

  // Počáteční data
  await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
  await store.bucket('orders').insert({ id: '2', status: 'pending', total: 200 });

  // Definice reaktivního pohledu
  await logic.defineView({
    name: 'paidOrders',
    from: { o: 'orders' },
    where: { 'o.status': 'paid' },
    select: { id: 'o.id', total: 'o.total' },
    reactive: true,
  });

  // Získání počátečních dat
  const initial = logic.queryView('paidOrders');
  console.log('Počáteční zaplacené objednávky:', initial);
  // → [{ id: '1', total: 100 }]

  // Sledování všech aktualizací
  const updates: Record<string, unknown>[][] = [];
  const unsubscribe = logic.subscribeView('paidOrders', (data) => {
    updates.push(data);
    console.log(`Aktualizace #${updates.length}: ${data.length} zaplacených objednávek`);
  });

  // Nová zaplacená objednávka → callback se zavolá
  await store.bucket('orders').insert({ id: '3', status: 'paid', total: 300 });
  await logic.settle();
  // → Aktualizace #1: 2 zaplacené objednávky

  // Čekající objednávka se stane zaplacenou → callback se zavolá
  await store.bucket('orders').update('2', { id: '2', status: 'paid', total: 200 });
  await logic.settle();
  // → Aktualizace #2: 3 zaplacené objednávky

  // Vložena čekající objednávka → callback se NEZAVOLÁ (irelevantní pro pohled)
  await store.bucket('orders').insert({ id: '4', status: 'pending', total: 50 });
  await logic.settle();
  // (žádný callback — insert je odfiltrován)

  console.log(`Celkem přijatých aktualizací: ${updates.length}`); // 2

  // Úklid
  unsubscribe();
  await logic.destroy();
  await store.stop();
}

main();
```

## Životní cyklus odběru

```text
  logic.subscribeView('myView', callback)
        │
        │  Vrací () => void (odhlášení)
        │
        ▼
  ┌─────────────────────────────────────────┐
  │  Aktivní odběr                           │
  │                                          │
  │  Mutace zdroje → settle() → callback    │
  │  Mutace zdroje → settle() → callback    │
  │  Mutace zdroje → settle() → callback    │
  │  ...                                     │
  └─────────────────────────────────────────┘
        │
  unsubscribe()
        │
        ▼
  (žádné další callbacky)
```

## Vzor: Odběr s úklidem

Běžný vzor pro správu životního cyklu odběru:

```typescript
function createLiveFeed(logic: Logic, viewName: string) {
  let results = logic.queryView(viewName);

  const unsubscribe = logic.subscribeView(viewName, (data) => {
    results = data;
    onUpdate(results);
  });

  function onUpdate(data: Record<string, unknown>[]) {
    console.log(`[${viewName}] ${data.length} záznamů`);
  }

  // Počáteční vykreslení
  onUpdate(results);

  // Vrácení funkce pro úklid
  return () => {
    unsubscribe();
  };
}

// Použití
const cleanup = createLiveFeed(logic, 'dashboard');
// ... později
cleanup();
```

## Cvičení

Vytvořte reaktivní pohled `highValueOrders`, který zobrazuje objednávky s `total > 500`. Přihlaste se k jeho odběru a sledujte, kolikrát se callback zavolá, když:

1. Vložíte objednávku s total 100 (NEMĚL by spustit callback)
2. Vložíte objednávku s total 1000 (měl by spustit callback)
3. Aktualizujete total první objednávky na 600 (měl by spustit callback)

<details>
<summary>Řešení</summary>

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
  console.log(`Callback #${callbackCount}: ${data.length} objednávek vysoké hodnoty`);
});

// 1. Nízká hodnota — žádný callback
await store.bucket('orders').insert({ id: 'o1', total: 100, status: 'active' });
await logic.settle();
console.log(`Po vložení nízké hodnoty: ${callbackCount} callbacků`); // 0

// 2. Vysoká hodnota — callback se zavolá
await store.bucket('orders').insert({ id: 'o2', total: 1000, status: 'active' });
await logic.settle();
console.log(`Po vložení vysoké hodnoty: ${callbackCount} callbacků`); // 1

// 3. Aktualizace na vysokou hodnotu — callback se zavolá
await store.bucket('orders').update('o1', { id: 'o1', total: 600, status: 'active' });
await logic.settle();
console.log(`Po aktualizaci na vysokou hodnotu: ${callbackCount} callbacků`); // 2

unsubscribe();
```

**Klíčové body:**

- Kontrola relevance zcela přeskočí vložení nízké hodnoty
- Vložení vysoké hodnoty spustí obnovení a callback
- Aktualizace ze 100 na 600 překročí práh a spustí callback
- Vždy zavolejte `settle()` před kontrolou počtu callbacků

</details>

## Shrnutí

- **`subscribeView()`** registruje callback, který se zavolá při každé re-materializaci pohledu
- Callback dostává **kompletní pole výsledků** (ne deltu)
- **NEVOLÁ se s počátečními daty** — použijte `queryView()` pro získání počátečního snímku
- Vrací **synchronní funkci pro odhlášení** `() => void`
- Více odběratelů na jeden pohled je podporováno; každý je nezávislý
- Irelevantní změny (odfiltrované podmínkou `where`) nespouštějí callbacky
- Vždy zavolejte **`settle()`** po mutacích před ověřováním chování callbacku

## Reference API

- [Odvozené pohledy](../../reference/derived-views.md) — `subscribeView()`, `queryView()`
- [Logic](../../reference/logic.md) — `Logic.subscribeView()`, `Logic.queryView()`

---

Další: [Settle a testování](./03-settle-a-testovani.md)
