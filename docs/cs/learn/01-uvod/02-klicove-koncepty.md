# Klíčové koncepty

Než začneme psát kód, pochopme čtyři pilíře noex-logic a jak spolupracují. Každý pilíř řeší specifickou třídu problémů a všechny sdílejí stejný výrazový engine.

## Co se naučíte

- Čtyři pilíře: Expression Evaluator, vypočítané položky, odvozené pohledy, integritní omezení
- Jak jsou výrazy reprezentovány jako JSON stromy (žádný eval, žádný parser)
- Jak třída `Logic` orchestruje všechny čtyři subsystémy
- Jak se noex-logic vztahuje k noex-store
- Role reaktivity — automatické přehodnocení při změně dat

## Čtyři pilíře

```text
┌─────────────────────────────────────────────────────────────┐
│                        Logic                                 │
│                    (orchestrátor)                             │
│                                                              │
│   ┌──────────────────────────────────────────────────────┐  │
│   │             Expression Evaluator                      │  │
│   │                                                       │  │
│   │   Sdílený engine pro vyhodnocování JSON výrazových    │  │
│   │   stromů                                              │  │
│   │   { $add: [1, 2] }  →  3                              │  │
│   │   '$price'  →  record.price                           │  │
│   └───────┬──────────────┬──────────────┬────────────────┘  │
│           │              │              │                    │
│           ▼              ▼              ▼                    │
│   ┌─────────────┐ ┌───────────┐ ┌──────────────┐           │
│   │  Computed   │ │  Derived  │ │  Integrity   │           │
│   │  Fields     │ │  Views    │ │  Constraints │           │
│   │             │ │           │ │              │           │
│   │  "Co        │ │ "Na co se │ │ "Co musí     │           │
│   │  počítat"   │ │  dotázat" │ │  platit"     │           │
│   └─────────────┘ └───────────┘ └──────────────┘           │
│                                                              │
│                     ┌───────────┐                           │
│                     │ noex-store│                           │
│                     │ (data)    │                           │
│                     └───────────┘                           │
└─────────────────────────────────────────────────────────────┘
```

### Pilíř 1: Expression Evaluator

Expression Evaluator je sdílený výpočetní engine. Přijímá JSON výrazový strom a kontext (aktuální záznam) a vrací výsledek.

**Výrazy jsou JSON — ne řetězce:**

```typescript
// Takto noex-logic NEFUNGUJE:
const expr = 'price * quantity';  // ❌ Řetězec — potřebuje parser, náchylný k injekci

// Takto noex-logic FUNGUJE:
const expr = { $multiply: ['$price', '$quantity'] };  // ✓ JSON strom — strukturovaný, bezpečný, validovatelný
```

Výraz je jeden z:
- **Literál**: `42`, `'hello'`, `true`, `null`
- **Reference pole**: `'$price'` (čte `price` z aktuálního záznamu)
- **Operátor**: `{ $add: [1, 2] }` (objekt s jedním klíčem s prefixem `$`)

Operátory se mohou vnořovat do libovolné hloubky:

```typescript
// (price + tax) * quantity
{ $multiply: [{ $add: ['$price', '$tax'] }, '$quantity'] }
```

Evaluátor poskytuje 30+ vestavěných operátorů v 6 kategoriích:

| Kategorie | Příklady | Účel |
|-----------|----------|------|
| Aritmetické | `$add`, `$multiply`, `$round` | Matematické operace |
| Porovnávací | `$eq`, `$gt`, `$between`, `$in` | Porovnání hodnot |
| Logické | `$and`, `$or`, `$not`, `$cond` | Booleovská logika a větvení |
| Řetězcové | `$concat`, `$upper`, `$trim`, `$substring` | Manipulace s textem |
| Datumové | `$now`, `$year`, `$daysBetween`, `$dateAdd` | Operace s daty |
| Agregační | `$sum`, `$avg`, `$min`, `$max`, `$count` | Skupinové výpočty |

### Pilíř 2: Vypočítané položky

Vypočítaná položka je hodnota, která se automaticky počítá z ostatních polí stejného záznamu. Vzorec deklarujete jednou a systém ho přepočítá kdykoli se změní závislost.

```typescript
await logic.defineComputed('orders', {
  total: {
    depends: ['qty', 'unitPrice'],
    expr: { $multiply: ['$qty', '$unitPrice'] },
  },
});
```

Když vložíte nebo aktualizujete záznam v bucketu `orders`, pole `total` se automaticky vypočítá. Žádná zapisovací cesta nemůže zapomenout na přepočet.

Vypočítané položky mohou záviset na jiných vypočítaných položkách:

```text
  qty, unitPrice
        │
        ▼
  ┌──────────┐
  │  total   │  = qty * unitPrice
  └────┬─────┘
       │
       ▼
  ┌──────────┐
  │  taxed   │  = total * (1 + taxRate)
  └──────────┘
```

Systém detekuje pořadí závislostí (topologické řazení) a počítá pole ve správném pořadí. Cyklické závislosti jsou detekovány a odmítnuty s chybou `CyclicDependencyError`.

### Pilíř 3: Odvozené pohledy

Odvozený pohled je deklarativní dotaz přes jeden nebo více bucketů. Představte si ho jako SQL VIEW, ale vyjádřený jako JSON definice místo SQL řetězce.

```typescript
await logic.defineView({
  name: 'invoicesWithCustomer',
  from: { i: 'invoices', c: 'customers' },
  join: { 'i.customerId': 'c.id' },
  where: { 'i.status': 'unpaid' },
  select: {
    invoiceId: 'i.id',
    customerName: 'c.name',
    total: 'i.total',
  },
  orderBy: [{ field: 'total', direction: 'desc' }],
  limit: 10,
  reactive: true,
});
```

Pipeline pohledu zpracovává data v tomto pořadí:

```text
  from (zdroje)
    │
    ▼
  join (kombinace záznamů)
    │
    ▼
  where (filtr)
    │
    ▼
  groupBy (agregace)
    │
    ▼
  select (projekce polí)
    │
    ▼
  orderBy (řazení)
    │
    ▼
  limit (oříznutí)
    │
    ▼
  výsledky
```

Pohledy mohou odkazovat na jiné pohledy pomocí prefixu `@` (`from: { s: '@salesSummary' }`), což umožňuje vrstvené datové transformace. Cyklické reference jsou detekovány a odmítnuty.

Když je `reactive: true`, pohled se automaticky re-materializuje kdykoli se změní zdrojová data. Můžete se přihlásit k odběru aktualizovaných výsledků:

```typescript
const unsub = logic.subscribeView('invoicesWithCustomer', (results) => {
  console.log('Aktualizováno:', results);
});
```

### Pilíř 4: Integritní omezení

Omezení je deklarativní pravidlo, které musí platit, aby mutace dat uspěla. Omezení se vyhodnocují automaticky — každá zapisovací cesta prochází stejnou validací.

```typescript
await logic.defineConstraint({
  name: 'positivePrice',
  on: 'products',
  expr: { $gt: ['$price', 0] },
  message: 'Price must be positive',
});
```

Existují dva rozsahy:

| Rozsah | Validuje | Případ použití |
|--------|----------|----------------|
| `record` (výchozí) | Jeden záznam izolovaně | Pravidla na úrovni polí: „price > 0", „email obsahuje @" |
| `group` | Všechny záznamy sdílející klíč `groupBy` | Pravidla napříč záznamy: „max 5 nezaplacených faktur na zákazníka" |

Když je omezení porušeno, systém vyhodí `ConstraintViolationError` s názvem omezení a zprávou.

## Orchestrátor Logic

Třída `Logic` spojuje vše dohromady. Spravuje životní cyklus všech čtyř subsystémů a poskytuje jednotné API:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

// 1. Spuštění store a logic
const store = await Store.start();
const logic = await Logic.start({ store });

// 2. Definice vypočítaných položek, pohledů, omezení
await logic.defineComputed(/* ... */);
await logic.defineView(/* ... */);
await logic.defineConstraint(/* ... */);

// 3. Použití: dotazy na pohledy, validace záznamů
const results = logic.queryView('myView');
logic.validateRecord('myBucket', record, 'insert');

// 4. Čekání na asynchronní práci (důležité v testech)
await logic.settle();

// 5. Úklid
await logic.destroy();
await store.stop();
```

Instance `Logic` je stavová — drží všechny definice, spravuje odběry událostí ze store a koordinuje přepočty. Vždy zavolejte `destroy()`, když skončíte.

## Vztah k noex-store

noex-logic **závisí na** noex-store. Store poskytuje datovou vrstvu (buckety, schémata, CRUD, události). noex-logic přidává výpočetní vrstvu navrch:

```text
┌──────────────────────────────┐
│  Aplikační kód                │
│                               │
│  logic.queryView(...)         │
│  logic.validateRecord(...)    │
└──────────────┬───────────────┘
               │
┌──────────────▼───────────────┐
│  noex-logic                   │
│                               │
│  Výrazy, vypočítané položky   │
│  Pohledy, omezení             │
└──────────────┬───────────────┘
               │ odebírá události,
               │ čte/zapisuje záznamy
┌──────────────▼───────────────┐
│  noex-store                   │
│                               │
│  Buckety, schémata, indexy    │
│  CRUD, události, transakce    │
└──────────────────────────────┘
```

noex-logic **nenahrazuje** noex-store. Stále definujete buckety, vkládáte záznamy a provádíte CRUD přes store. noex-logic přidává „chytrou" vrstvu: automatické výpočty, deklarativní dotazy a validační pravidla.

## Model reaktivity

Když se změní data ve store, noex-logic reaguje:

```text
  store.bucket('orders').insert({ qty: 5, unitPrice: 100 })
                │
                ▼
  Store emituje událost 'bucket.orders.inserted'
                │
          ┌─────┴──────────────────────┐
          ▼                            ▼
  ComputedManager                ViewManager
  přepočítá 'total'              re-materializuje
  pro nový záznam                reaktivní pohledy
          │                            │
          ▼                            ▼
  store.update(id,               callbacky odběratelů
  { total: 500 })                se spustí s novými výsledky
```

Toto se děje automaticky. Deklarujete vypočítané položky a pohledy a systém udržuje vše synchronizované. Metoda `settle()` vám umožní počkat na dokončení veškeré probíhající asynchronní práce — nezbytné pro testy.

## Cvičení

Přiřaďte každý scénář k pilíři noex-logic, který ho řeší:

1. „Zobrazit top 10 zákazníků podle celkových nákupů"
2. „Každá objednávka musí mít kladné množství"
3. „Mezisoučet každé položky by měl vždy odpovídat qty * price"
4. „Žádný zákazník nemůže dlužit více než 10 000 $ celkem"
5. „Zobrazit všechny produkty s názvy jejich kategorií (z jiného bucketu)"

Možnosti pilířů: **Vypočítaná položka**, **Odvozený pohled**, **Omezení záznamu**, **Skupinové omezení**

<details>
<summary>Řešení</summary>

1. **Odvozený pohled** — agregace napříč buckety s groupBy, orderBy a limit
2. **Omezení záznamu** — validace jednoho záznamu: `{ $gt: ['$quantity', 0] }`
3. **Vypočítaná položka** — automatický výpočet: `{ $multiply: ['$qty', '$price'] }`
4. **Skupinové omezení** — validace napříč záznamy seskupenými podle customerId
5. **Odvozený pohled** — join mezi buckety products a categories

</details>

## Shrnutí

- **Expression Evaluator** je sdílený engine — vyhodnocuje JSON výrazové stromy oproti kontextu záznamu
- **Vypočítané položky** deklarují „co počítat" — systém se stará o „kdy" (při insert/update) a „v jakém pořadí" (topologické řazení)
- **Odvozené pohledy** deklarují „na co se dotázat" — joiny, filtry, skupiny, řazení, limity — vše jako JSON definice
- **Integritní omezení** deklarují „co musí platit" — validováno při každé mutaci, ne jen ve specifických code path
- Třída **Logic** orchestruje všechny čtyři pilíře, spravuje odběry událostí a koordinuje reaktivitu
- noex-logic staví **nad** noex-store — store zpracovává data, logic zpracovává výpočty
- `settle()` čeká na všechny asynchronní přepočty — nezbytné pro spolehlivé testy

## API Reference

- [Reference Index](../../reference/index.md) — přehled všech referenčních dokumentů

---

Další: [Vaše první Logic instance](../02-zaciname/01-prvni-logic.md)
