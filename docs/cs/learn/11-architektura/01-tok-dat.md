# Tok dat

Pochopení toku dat přes noex-logic vám pomůže uvažovat o tom, kdy probíhají výpočty, co spouští obnovení pohledu a kde se vynucují integritní omezení. Tato kapitola mapuje kompletní pipeline od mutace ve store až po finální callback odběratele.

## Co se naučíte

- Jak čtyři subsystémy (Expression Evaluator, ComputedManager, ViewManager, ConstraintManager) spolupracují
- Role třídy `Logic` jako orchestrátora
- Událostmi řízený pipeline od mutací store po notifikace odběratelů
- Kde se v toku dat provádí validace integritních omezení

## Čtyři subsystémy

noex-logic se skládá ze čtyř nezávislých subsystémů orchestrovaných třídou `Logic`:

```text
┌──────────────────────────────────────────────────────────┐
│                        Logic                             │
│                    (orchestrátor)                         │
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
   Používán všemi třemi manažery        Voláno na vyžádání
   pro vyhodnocování výrazů             aplikačním kódem
```

Každý subsystém má jasně definovanou odpovědnost:

| Subsystém | Odpovědnost |
|-----------|-------------|
| **ExpressionEvaluator** | Vyhodnocuje stromy JSON výrazů. Používají ho všechny tři manažery. Bezstavový — uchovává pouze registrace operátorů. |
| **ComputedManager** | Sleduje události store (`inserted`, `updated`), přepočítává hodnoty odvozených položek a zapisuje je zpět do store. |
| **ViewManager** | Materializuje dotazy napříč buckety, udržuje inkrementální indexy, notifikuje odběratele při změnách dat. |
| **ConstraintManager** | Vyhodnocuje booleovské výrazy nad záznamy na vyžádání. NESLEDUJE události store — validace je iniciována volajícím. |

## Pipeline mutace

Zde je kompletní tok dat při vložení záznamu:

```text
  Aplikační kód
      │
      │  1. logic.validateRecord('orders', record, 'insert')
      │     ┌─────────────────────┐
      ├────►│ ConstraintManager    │──► vyhodí ConstraintViolationError
      │     │ validate()          │    pokud se výraz vyhodnotí jako false
      │     └─────────────────────┘
      │
      │  2. store.bucket('orders').insert(record)
      │     ┌─────────────────────┐
      ├────►│ Store               │
      │     └────────┬────────────┘
      │              │
      │              │  emituje: bucket.orders.inserted
      │              │
      │     ┌────────▼────────────┐
      │     │ ComputedManager     │  3. Přepočítá odvozené položky
      │     │ (naslouchač událostí)│     vyhodnotí výrazy
      │     └────────┬────────────┘     zapíše aktualizovaný záznam zpět
      │              │
      │              │  store.bucket('orders').update(key, computedValues)
      │              │  emituje: bucket.orders.updated
      │              │
      │     ┌────────▼────────────┐
      │     │ ViewManager         │  4. Přijme deltu
      │     │ (naslouchač událostí)│     aplikuje inkrementální aktualizaci
      │     └────────┬────────────┘     nebo spustí úplný přepočet
      │              │
      │              │  notifikuje odběratele
      │              │
      │     ┌────────▼────────────┐
      │     │ Callbacky           │  5. Callback s novými výsledky
      │     │ odběratelů          │
      │     └─────────────────────┘
```

Klíčová pozorování:

1. **Validace integritních omezení je synchronní a na vyžádání** — voláte ji explicitně před mutací. Nepřihlašuje se k odběru událostí store.
2. **Přepočet vypočítaných položek je asynchronní a automatický** — spouštěn událostmi store, nikoli aplikačním kódem.
3. **Obnovení pohledu je asynchronní a automatické** — spouštěno událostmi store (včetně události aktualizace vypočítané položky).
4. **Pohledy vidí vypočítané hodnoty** — protože událost aktualizace vypočítané položky spustí druhé obnovení pohledu.

## Tok událostí ComputedManager

Když je ComputedManager registrován pro bucket, přihlásí se k odběru dvou událostí:

```text
  Událost store: bucket.orders.inserted
      │
      ▼
  Naslouchač ComputedManager
      │
      ├─ Pro každou vypočítanou položku (v topologickém pořadí):
      │   ├─ Vyhodnotí výraz se záznamem jako kontextem
      │   └─ Shromáždí vypočítané hodnoty
      │
      └─ store.bucket('orders').update(key, { totalPrice: 300, ... })
           │
           └─ Emituje: bucket.orders.updated
```

U událostí aktualizace ComputedManager zkontroluje, zda se změnilo nějaké **zdrojové pole**:

```text
  Událost store: bucket.orders.updated
      │
      ▼
  Naslouchač ComputedManager
      │
      ├─ Kontrola: změnilo se nějaké pole v `depends`?
      │   ├─ ANO → přepočítat všechny vypočítané položky, zapsat aktualizaci
      │   └─ NE  → přeskočit (zabraňuje nekonečné smyčce)
```

Tento mechanismus kontroly závislostí zabraňuje nekonečným smyčkám: aktualizace vypočítané položky mění pouze vypočítané hodnoty, které nejsou v seznamu `depends` žádné položky.

## Tok událostí ViewManager

ViewManager se přihlásí k odběru `bucket.{name}.*` pro každý zdrojový bucket:

```text
  Událost store: bucket.orders.updated
      │
      ▼
  Naslouchač ViewManager
      │
      ├─ Sestavení ViewDelta (type, alias, key, record, oldRecord)
      │
      ├─ Kontrola relevance (může přeskočit, pokud WHERE obsahuje
      │   jednoduchou rovnost, které delta neodpovídá)
      │
      ├─ Pokus o inkrementální cestu:
      │   ├─ SimpleViewState.applyDelta()
      │   ├─ JoinViewState.applyDelta()
      │   └─ AggregateViewState.applyDelta()
      │
      ├─ Pokud inkrementální cesta uspěla:
      │   ├─ Notifikace odběratelů
      │   └─ Kaskáda na závislé pohledy (reference @viewName)
      │
      └─ Pokud inkrementální cesta selhala:
          └─ Úplný přepočet (načtení všech zdrojů, opětovné spuštění
             zkompilovaného pohledu)
```

## Logic jako orchestrátor

Třída `Logic` propojuje vše dohromady, ale sama neimplementuje žádnou logiku:

```text
  logic.defineComputed('orders', fields)
      │
      ├─► computed.define(config)       ← paměť + odběry událostí
      └─► persistence.saveComputed()    ← úložiště

  logic.defineView(definition)
      │
      ├─► views.define(definition)      ← paměť + materializace + reaktivita
      └─► persistence.saveView()        ← úložiště

  logic.settle()
      │
      ├─► computed.settle()             ← čekání na přepočty
      └─► views.settle()               ← čekání na obnovení pohledů
```

`settle()` je synchronizační bod — čeká, dokud veškerá asynchronní práce obou manažerů neskončí.

## Cvičení

Nakreslete (na papír nebo si to představte) tok dat pro tento scénář:

1. Reaktivní pohled `activeOrders` filtruje objednávky, kde `status = 'active'`
2. Vypočítaná položka `totalPrice` je definována na `orders` (qty * unitPrice)
3. Aplikace vloží novou objednávku s `status: 'active', qty: 3, unitPrice: 100`

Kolik událostí store se emituje? Kolikrát se pohled obnoví?

<details>
<summary>Řešení</summary>

**Události:**

1. `bucket.orders.inserted` — z počátečního vložení
2. `bucket.orders.updated` — ze zápisu `totalPrice: 300` ComputedManagerem

**Obnovení pohledu:**

Pohled se obnoví **dvakrát**:

1. První obnovení: spuštěno událostí `inserted` — pohled přidá záznam (odpovídá `status = 'active'`), ale `totalPrice` ještě nemusí být vypočítána.
2. Druhé obnovení: spuštěno událostí `updated` — pohled aktualizuje záznam, nyní s `totalPrice: 300`.

Po `logic.settle()` pohled zobrazuje záznam s vypočítanou `totalPrice`.

**Proto je `settle()` nezbytný** — bez něj byste mohli dotazovat pohled mezi těmito dvěma obnoveními a vidět zastaralou `totalPrice`.

</details>

## Shrnutí

- **ExpressionEvaluator** je bezstavový — používán všemi třemi manažery pro vyhodnocování
- **ComputedManager** naslouchá událostem `inserted`/`updated` a zapisuje vypočítané hodnoty zpět do store
- **ViewManager** naslouchá všem událostem bucketů, aplikuje inkrementální delty, pokud je to možné, a notifikuje odběratele
- **ConstraintManager** funguje na vyžádání — volaný explicitně aplikačním kódem, neřízený událostmi
- **Logic** orchestruje všechny subsystémy a poskytuje `settle()` pro synchronizaci
- Pipeline mutace: validace -> vložení -> výpočet -> obnovení pohledu -> callback odběratele

## Reference API

- [Logic](../../reference/logic.md) — `Logic.start()`, `settle()`, `destroy()`
- [Vypočítané položky](../../reference/computed-fields.md) — `ComputedManager`
- [Odvozené pohledy](../../reference/derived-views.md) — `ViewManager`
- [Integritní omezení](../../reference/constraints.md) — `ConstraintManager`

---

Další: [Strategie materializace](./02-strategie-materializace.md)
