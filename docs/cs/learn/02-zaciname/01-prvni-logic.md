# Vaše první Logic instance

Viděli jste, co noex-logic nabízí na vysoké úrovni. Nyní je čas psát skutečný kód. V této kapitole nainstalujete knihovnu, spustíte Logic instanci, prozkoumáte její životní cyklus a čistě ji ukončíte. Na konci budete mít běžící Logic vrstvu připravenou pro výrazy, vypočítané položky, pohledy a omezení.

## Co se naučíte

- Jak nainstalovat `@hamicek/noex-logic` a jeho peer dependency
- Jak spustit Logic instanci pomocí `Logic.start()` a nakonfigurovat ji s `LogicConfig`
- Kompletní životní cyklus: start, definice, použití, settle, destroy
- Jak vyhodnocovat výrazy přímo pomocí `evaluateExpression()`
- Jak validovat výrazy před použitím pomocí `validateExpression()`

## Instalace

noex-logic staví na `@hamicek/noex-store`, který staví na `@hamicek/noex`. Nainstalujte všechny tři:

```bash
npm install @hamicek/noex-logic @hamicek/noex-store @hamicek/noex
```

`@hamicek/noex-store` poskytuje datovou vrstvu (buckety, schémata, CRUD). `@hamicek/noex` poskytuje actor framework (GenServer, Supervisor) a persistence adaptery.

## Spuštění Logic instance

Logic instance se vytváří asynchronní factory metodou `Logic.start()`:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

const store = await Store.start();
const logic = await Logic.start({ store });
```

To je vše. Logická vrstva běží. Pod kapotou `Logic.start()` provede následující:

```text
  Logic.start({ store, persistence? })
        │
        ├── 1. Vytvoří ExpressionEvaluator (registrace 30+ vestavěných operátorů)
        ├── 2. Vytvoří ComputedManager (sleduje události bucketů)
        ├── 3. Vytvoří ViewManager (materializuje dotazy)
        ├── 4. Vytvoří ConstraintManager (validuje mutace)
        ├── 5. Vytvoří LogicPersistence (pokud je adaptér poskytnut)
        ├── 6. Obnoví uložené definice (pokud je perzistence zapnutá)
        │
        ▼
  Logic instance (připravena pro defineComputed, defineView, …)
```

Konstruktor je privátní — vždy používáte `Logic.start()`. To zajišťuje, že veškerá asynchronní inicializace (obnova uložených definic) proběhne, než obdržíte referenci na Logic.

## LogicConfig

`Logic.start()` přijímá konfigurační objekt se dvěma poli:

```typescript
const logic = await Logic.start({
  store: store,
  persistence: adapter,  // volitelné
});
```

| Volba | Typ | Povinná | Účel |
|-------|-----|---------|------|
| `store` | `Store` | Ano | Instance noex-store — poskytuje data a události |
| `persistence` | `StorageAdapter` | Ne | Storage adaptér pro perzistenci definic napříč restarty |

### Závislost na Store

noex-logic vyžaduje běžící store. Logic instance se přihlásí k odběru událostí store (inserty, updaty, delety) pro spouštění přepočtů a aktualizací pohledů. Store musíte spustit před spuštěním Logic:

```typescript
// ✓ Správně: nejprve spusťte store
const store = await Store.start();
const logic = await Logic.start({ store });

// ✗ Špatně: nelze předat nespuštěný store
```

### Perzistence (volitelná)

Ve výchozím stavu žijí definice (vypočítané položky, pohledy, omezení) pouze v paměti. Pokud poskytnete `StorageAdapter`, jsou automaticky ukládány a obnoveny při restartu:

```typescript
import { MemoryAdapter } from '@hamicek/noex';

const adapter = new MemoryAdapter();
const logic = await Logic.start({ store, persistence: adapter });

// Definice jsou nyní automaticky perzistovány
await logic.defineComputed('orders', { /* … */ });
// Uloženo do adaptéru pod klíčem 'logic:computed:orders'
```

Perzistenci pokryjeme podrobně v pozdější kapitole. Prozatím ji přeskočte.

## Životní cyklus Logic

Logic instance má tři fáze:

```text
┌───────────────────────────────────────────────────────────┐
│                    ŽIVOTNÍ CYKLUS LOGIC                      │
│                                                            │
│   Logic.start({ store })                                   │
│        │                                                   │
│        ▼                                                   │
│   ┌────────────────────────────────────────────────────┐  │
│   │                      BĚŽÍ                          │  │
│   │                                                     │  │
│   │  defineComputed()  ── automatický přepočet položek   │  │
│   │  defineView()      ── dotazy napříč buckety          │  │
│   │  defineConstraint()── validační pravidla             │  │
│   │  queryView()       ── čtení výsledků pohledu         │  │
│   │  subscribeView()   ── reaktivní odběry               │  │
│   │  validateRecord()  ── kontrola omezení               │  │
│   │  evaluateExpression() ── ad-hoc vyhodnocení          │  │
│   │  validateExpression() ── kontrola syntaxe výrazu     │  │
│   │  settle()          ── čekání na probíhající práci     │  │
│   └──────────────────────────┬─────────────────────────┘  │
│                              │                             │
│                     logic.destroy()                        │
│                              │                             │
│                              ▼                             │
│   ┌────────────────────────────────────────────────────┐  │
│   │                    ZNIČENO                          │  │
│   │                                                     │  │
│   │  Odběry událostí odebrány                           │  │
│   │  Reaktivní pohledy odhlášeny                        │  │
│   │  Sledovače vypočítaných položek odpojeny             │  │
│   │  Veškerý interní stav uvolněn                       │  │
│   └────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────┘
```

### Spuštění

`Logic.start()` je jediný způsob, jak vytvořit Logic instanci. Vrací `Promise<Logic>`:

```typescript
const logic = await Logic.start({ store });
// Logic je plně inicializována a připravena pro definice
```

### Běh

Po spuštění můžete definovat vypočítané položky, pohledy a omezení. Všechny operace jsou okamžitě aktivní — neexistuje žádný explicitní krok „zapnout".

### Settle

Přepočty vypočítaných položek a aktualizace reaktivních pohledů probíhají asynchronně. Pokud potřebujete zajistit, že veškerá probíhající práce je hotová (například před asercemi v testu), zavolejte `settle()`:

```typescript
await store.bucket('orders').insert({ qty: 5, unitPrice: 100 });

// Vypočítané položky se přepočítávají asynchronně…
await logic.settle();

// Nyní jsou všechny přepočty hotové — bezpečné čtení
const order = await store.bucket('orders').get('1');
console.log(order?.total); // 500
```

### Zničení

Vždy zničte Logic instanci, když skončíte. `destroy()` odstraní všechny odběry událostí a uvolní prostředky:

```typescript
await logic.destroy();
await store.stop();
```

Zničte Logic **před** zastavením store. Logic instance musí odpojit své posluchače událostí, dokud store ještě běží.

## Přímé vyhodnocování výrazů

Logic instanci můžete použít k vyhodnocení výrazů bez definování vypočítaných položek nebo pohledů. To je užitečné pro jednorázové výpočty:

```typescript
const result = logic.evaluateExpression(
  { $multiply: ['$price', '$quantity'] },
  { record: { price: 25, quantity: 4 } },
);
console.log(result); // 100
```

První argument je výraz (JSON strom). Druhý je `EvalContext` — objekt s polem `record` obsahujícím data, oproti kterým se vyhodnocuje.

## Validace výrazů

Před použitím výrazu (zejména takového z uživatelského vstupu) ho můžete validovat:

```typescript
const result = logic.validateExpression(
  { $add: ['$price', '$tax'] },
);

console.log(result.valid);            // true
console.log(result.errors);           // []
console.log(result.referencedFields); // Set { 'price', 'tax' }
```

Validace kontroluje názvy operátorů, počty argumentů, hloubku vnořování a vrací množinu referovaných polí. Toto pokryjeme podrobně v kapitole o výrazovém jazyce.

## Kompletní příklad

Vše pohromadě — spuštění store, spuštění Logic, vyhodnocení výrazu a úklid:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  // 1. Spuštění store
  const store = await Store.start({ name: 'first-logic' });
  console.log(`Store "${store.name}" started`);

  // 2. Spuštění logické vrstvy
  const logic = await Logic.start({ store });
  console.log('Logic started');

  // 3. Přímé vyhodnocení výrazu
  const totalPrice = logic.evaluateExpression(
    { $multiply: [{ $add: ['$price', '$tax'] }, '$qty'] },
    { record: { price: 100, tax: 21, qty: 3 } },
  );
  console.log('Total price:', totalPrice); // 363

  // 4. Validace výrazu
  const validation = logic.validateExpression(
    { $multiply: ['$a', '$b'] },
  );
  console.log('Valid:', validation.valid);                // true
  console.log('Fields:', [...validation.referencedFields]); // ['a', 'b']

  // 5. Validace neplatného výrazu
  const bad = logic.validateExpression(
    { $add: 'not-an-array' },
  );
  console.log('Valid:', bad.valid);   // false
  console.log('Errors:', bad.errors); // ['$add expects [a, b], got string']

  // 6. Úklid
  await logic.destroy();
  await store.stop();
  console.log('Shutdown complete');
}

main();
```

## Cvičení

Bez spuštění kódu předpovězte výstup každého volání `evaluateExpression`:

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
<summary>Řešení</summary>

**Q1: `13`**
`$add: [10, 3]` → 10 + 3 = 13

**Q2: `7`**
`$subtract: [10, 3]` → 10 - 3 = 7

**Q3: `50`**
Vnitřní: `$add: [3, 2]` → 5. Vnější: `$multiply: [10, 5]` → 50

**Q4: `'Hello, Alice!'`**
`$concat` spojí všechny části jako řetězce: "Hello, " + "Alice" + "!" = "Hello, Alice!"

**Q5: `42`**
Literální hodnota se vyhodnotí sama na sebe. Žádný operátor, žádná reference pole — jen číslo 42.

</details>

## Shrnutí

- Nainstalujte `@hamicek/noex-logic` společně s `@hamicek/noex-store` a `@hamicek/noex`
- Logic instanci vytvořte pomocí `await Logic.start({ store })` — konstruktor je privátní
- `LogicConfig` přijímá `store` (povinný) a `persistence` (volitelný `StorageAdapter`)
- Životní cyklus je: **start** → **definice a použití** → **settle** → **destroy**
- `evaluateExpression(expr, ctx)` vyhodnotí JSON výraz oproti kontextu záznamu
- `validateExpression(expr)` kontroluje syntaxi, argumenty operátorů a vrací referovaná pole
- `settle()` čeká na všechny probíhající přepočty — nezbytné v testech
- Vždy volejte `logic.destroy()` před `store.stop()` pro úklid odběrů událostí

## API Reference

- [Logic](../../reference/logic.md) — `Logic.start()`, `LogicConfig`, `settle()`, `destroy()`
- [Expression Evaluator](../../reference/expression-evaluator.md) — `evaluateExpression()`, `EvalContext`
- [Validator](../../reference/validator.md) — `validateExpression()`, `ValidationResult`

---

Další: [Základy výrazů](./02-zaklady-vyrazu.md)
