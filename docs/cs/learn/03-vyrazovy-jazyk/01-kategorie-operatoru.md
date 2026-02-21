# Kategorie operatoru

V predchozi kapitole jste se naucili zaklady: `$add`, `$multiply`, `$eq`, `$concat`. Ale noex-logic obsahuje **38 vestavnych operatoru** v 6 kategoriich. Tato kapitola je vasim kompletnim pruvodcem operatory na ucebni stezce — usporadanych podle kategorii s priklady a okrajovymi pripady.

## Co se naucite

- Vsech 6 kategorii operatoru a jejich operatory
- Tvar argumentu, ktery kazdy operator ocekava (jediny, par, trojice, pole)
- Jak se null a undefined hodnoty zpracovavaji v kazde kategorii
- Deleni nulou, prazdne kolekce a dalsi okrajove pripady
- Jak vybrat spravny operator pro vas pripad pouziti

## Prehled

```text
┌──────────────────────────────────────────────────────────┐
│                   38 BUILT-IN OPERATORS                   │
│                                                           │
│  Arithmetic (9)  │  Comparison (8)  │  Logical (4)       │
│  $add $subtract  │  $eq   $neq      │  $and  $or         │
│  $multiply       │  $gt   $gte      │  $not  $cond       │
│  $divide $mod    │  $lt   $lte      │                    │
│  $abs $round     │  $between $in    │                    │
│  $floor $ceil    │                  │                    │
│                  │                  │                    │
│  String (6)      │  Date (6)        │  Aggregate (5)     │
│  $concat $upper  │  $now  $year     │  $sum  $avg        │
│  $lower $length  │  $month $day     │  $min  $max        │
│  $trim           │  $daysBetween    │  $count            │
│  $substring      │  $dateAdd        │                    │
└──────────────────────────────────────────────────────────┘
```

## Aritmeticke (9 operatoru)

Aritmeticke operatory pracuji s cisly. Hodnoty null a undefined jsou povazovany za `0`.

| Operator | Tvar | Popis |
|----------|------|-------|
| `$add` | `[a, b]` | Scitani |
| `$subtract` | `[a, b]` | Odcitani |
| `$multiply` | `[a, b]` | Nasobeni |
| `$divide` | `[a, b]` | Deleni |
| `$mod` | `[a, b]` | Modulo (zbytek po deleni) |
| `$abs` | `value` | Absolutni hodnota |
| `$round` | `value` nebo `[value, decimals]` | Zaokrouhleni na cele cislo nebo N desetinnych mist |
| `$floor` | `value` | Zaokrouhleni dolu |
| `$ceil` | `value` | Zaokrouhleni nahoru |

### Priklady

```typescript
const ctx = { record: { price: 249.90, qty: 3, tax: 21 } };

// Zakladni aritmetika
logic.evaluateExpression({ $add: ['$price', '$tax'] }, ctx);       // 270.9
logic.evaluateExpression({ $subtract: ['$price', 50] }, ctx);      // 199.9
logic.evaluateExpression({ $multiply: ['$price', '$qty'] }, ctx);  // 749.7
logic.evaluateExpression({ $divide: ['$price', '$qty'] }, ctx);    // 83.3
logic.evaluateExpression({ $mod: [10, 3] }, ctx);                  // 1

// Zaokrouhlovani
logic.evaluateExpression({ $round: ['$price'] }, ctx);             // 250
logic.evaluateExpression({ $round: [249.956, 2] }, ctx);           // 249.96
logic.evaluateExpression({ $floor: '$price' }, ctx);              // 249
logic.evaluateExpression({ $ceil: '$price' }, ctx);               // 250

// Absolutni hodnota
logic.evaluateExpression({ $abs: -42 }, ctx);                      // 42
logic.evaluateExpression({ $abs: { $subtract: [10, 30] } }, ctx);  // 20
```

### Zpracovani null

```typescript
// Null je v aritmetice povazovan za 0
logic.evaluateExpression({ $add: [null, 5] }, ctx);       // 5
logic.evaluateExpression({ $multiply: [null, 100] }, ctx); // 0

// Nedefinovana pole jsou take povazovana za 0
logic.evaluateExpression({ $add: ['$missing', 5] }, ctx);  // 5
```

### Deleni nulou

```typescript
logic.evaluateExpression({ $divide: [5, 0] }, ctx);   // Infinity
logic.evaluateExpression({ $divide: [-5, 0] }, ctx);  // -Infinity
logic.evaluateExpression({ $divide: [0, 0] }, ctx);   // 0
logic.evaluateExpression({ $mod: [5, 0] }, ctx);       // 0
```

## Porovnavaci (8 operatoru)

Porovnavaci operatory vraceji `true` nebo `false`.

| Operator | Tvar | Popis |
|----------|------|-------|
| `$eq` | `[a, b]` | Strikni rovnost (`===`) |
| `$neq` | `[a, b]` | Strikni nerovnost (`!==`) |
| `$gt` | `[a, b]` | Vetsi nez |
| `$gte` | `[a, b]` | Vetsi nebo rovno |
| `$lt` | `[a, b]` | Mensi nez |
| `$lte` | `[a, b]` | Mensi nebo rovno |
| `$between` | `[value, min, max]` | `min <= value <= max` |
| `$in` | `[value, [...options]]` | Hodnota je v seznamu |

### Priklady

```typescript
const ctx = { record: { status: 'active', age: 25, role: 'admin' } };

// Rovnost (striktni — zadna typova konverze)
logic.evaluateExpression({ $eq: ['$status', 'active'] }, ctx);  // true
logic.evaluateExpression({ $eq: [0, null] }, ctx);               // false
logic.evaluateExpression({ $neq: ['$status', 'deleted'] }, ctx); // true

// Razeni (numericke porovnani)
logic.evaluateExpression({ $gt: ['$age', 18] }, ctx);   // true
logic.evaluateExpression({ $gte: ['$age', 25] }, ctx);  // true
logic.evaluateExpression({ $lt: ['$age', 30] }, ctx);   // true
logic.evaluateExpression({ $lte: ['$age', 24] }, ctx);  // false

// Rozsah
logic.evaluateExpression({ $between: ['$age', 18, 65] }, ctx);  // true

// Clenstvi
logic.evaluateExpression(
  { $in: ['$role', ['admin', 'moderator']] },
  ctx,
);  // true
```

### $eq pouziva striktni rovnost

`$eq` porovnava pomoci `===` — zadna typova konverze:

```typescript
logic.evaluateExpression({ $eq: [0, '0'] }, ctx);       // false (rozdilne typy)
logic.evaluateExpression({ $eq: [null, null] }, ctx);    // true
logic.evaluateExpression({ $eq: [null, undefined] }, ctx); // false
```

### $gt, $gte, $lt, $lte prevadeji na cislo

Operatory razeni prevadeji obe strany na cisla pred porovnanim:

```typescript
logic.evaluateExpression({ $gt: ['5', 3] }, ctx);  // true (Number('5') > 3)
```

## Logicke (4 operatory)

Logicke operatory kombinuji booleovske podminky s vyhodnocenim zkracenym obvod (short-circuit).

| Operator | Tvar | Popis |
|----------|------|-------|
| `$and` | `[...conditions]` | Vsechny podminky pravdive (short-circuit) |
| `$or` | `[...conditions]` | Jakakoli podminka pravdiva (short-circuit) |
| `$not` | `condition` | Logicka negace |
| `$cond` | `[condition, then, else]` | If / then / else |

### Priklady

```typescript
const ctx = {
  record: { age: 25, role: 'admin', active: true, score: 85 },
};

// $and — vsechny musi byt pravdive
logic.evaluateExpression(
  { $and: [
    { $gt: ['$age', 18] },
    { $eq: ['$active', true] },
  ]},
  ctx,
);  // true

// $or — alespon jedna musi byt pravdiva
logic.evaluateExpression(
  { $or: [
    { $eq: ['$role', 'admin'] },
    { $eq: ['$role', 'moderator'] },
  ]},
  ctx,
);  // true

// $not — logicka negace
logic.evaluateExpression(
  { $not: { $eq: ['$active', false] } },
  ctx,
);  // true

// $cond — if / then / else
logic.evaluateExpression(
  { $cond: [
    { $gte: ['$score', 80] },
    'pass',
    'fail',
  ]},
  ctx,
);  // 'pass'
```

### Vyhodnoceni zkracenym obvodem (short-circuit)

`$and` se zastavi na prvni nepravdive hodnote. `$or` se zastavi na prvni pravdive hodnote. `$cond` vyhodnocuje pouze zvolenou vetev:

```typescript
// Druha podminka se nikdy nevyhodnoti
logic.evaluateExpression(
  { $and: [false, { $divide: [1, 0] }] },
  ctx,
);  // false — zadne Infinity

// Spusti se pouze vetev "then"
logic.evaluateExpression(
  { $cond: [true, 42, { $divide: [1, 0] }] },
  ctx,
);  // 42 — vetev else je preskocena
```

### Prazdne kolekce

```typescript
logic.evaluateExpression({ $and: [] }, ctx);  // true  (vakuozne pravdive)
logic.evaluateExpression({ $or: [] }, ctx);   // false (vakuozne nepravdive)
```

## Retezcove (6 operatoru)

Retezcove operatory pracuji s textem. Hodnoty null jsou prevedeny na prazdne retezce.

| Operator | Tvar | Popis |
|----------|------|-------|
| `$concat` | `[...parts]` | Spojeni vsech casti jako retezcu |
| `$upper` | `value` | Prevod na VELKA PISMENA |
| `$lower` | `value` | Prevod na mala pismena |
| `$length` | `value` | Delka retezce |
| `$trim` | `value` | Odstraneni mezer na zacatku a konci |
| `$substring` | `[value, start]` nebo `[value, start, length]` | Extrakce podretezce |

### Priklady

```typescript
const ctx = {
  record: { first: 'Alice', last: 'Smith', email: '  alice@example.com  ' },
};

// Spojeni retezcu
logic.evaluateExpression(
  { $concat: ['$first', ' ', '$last'] },
  ctx,
);  // 'Alice Smith'

// Zmena velikosti pismen
logic.evaluateExpression({ $upper: '$first' }, ctx);  // 'ALICE'
logic.evaluateExpression({ $lower: '$last' }, ctx);   // 'smith'

// Delka
logic.evaluateExpression({ $length: '$first' }, ctx);  // 5

// Oriznuti mezer
logic.evaluateExpression({ $trim: '$email' }, ctx);  // 'alice@example.com'

// Podretezec
logic.evaluateExpression({ $substring: ['$first', 0, 3] }, ctx);  // 'Ali'
logic.evaluateExpression({ $substring: ['$first', 2] }, ctx);     // 'ice'
```

### Zpracovani null

```typescript
// Null je preveden na prazdny retezec
logic.evaluateExpression({ $concat: ['hello', null, 'world'] }, ctx);  // 'helloworld'
logic.evaluateExpression({ $upper: null }, ctx);   // ''
logic.evaluateExpression({ $length: null }, ctx);  // 0
```

## Datumove (6 operatoru)

Datumove operatory pracuji s ISO datovymi retezci a objekty `Date`.

| Operator | Tvar | Popis |
|----------|------|-------|
| `$now` | `true` | Aktualni datum/cas jako ISO retezec |
| `$year` | `dateValue` | Cislo roku (napr. 2024) |
| `$month` | `dateValue` | Mesic 1–12 |
| `$day` | `dateValue` | Den v mesici 1–31 |
| `$daysBetween` | `[dateA, dateB]` | Pocet dnu mezi A a B (B - A) |
| `$dateAdd` | `[date, amount, unit]` | Pridani casu k datu |

### Priklady

```typescript
const ctx = {
  record: {
    createdAt: '2024-06-15T10:30:00Z',
    dueDate: '2024-07-15T10:30:00Z',
  },
};

// Aktualni cas
logic.evaluateExpression({ $now: true }, ctx);
// '2024-06-20T14:30:00.000Z' (aktualni ISO casove razitko)

// Extrakce casti data
logic.evaluateExpression({ $year: '$createdAt' }, ctx);   // 2024
logic.evaluateExpression({ $month: '$createdAt' }, ctx);  // 6
logic.evaluateExpression({ $day: '$createdAt' }, ctx);    // 15

// Pocet dnu mezi
logic.evaluateExpression(
  { $daysBetween: ['$createdAt', '$dueDate'] },
  ctx,
);  // 30

// Pridani casu k datu
logic.evaluateExpression(
  { $dateAdd: ['$createdAt', 90, 'day'] },
  ctx,
);  // '2024-09-13T10:30:00.000Z'

logic.evaluateExpression(
  { $dateAdd: ['$createdAt', 3, 'month'] },
  ctx,
);  // '2024-09-15T10:30:00.000Z'
```

### Podporovane jednotky pro $dateAdd

| Jednotka | Popis |
|----------|-------|
| `'day'` | Kalendarni dny |
| `'month'` | Kalendarni mesice |
| `'year'` | Kalendarni roky |
| `'hour'` | Hodiny |
| `'minute'` | Minuty |

### Neplatna data

Neplatne datove retezce vraceji `null` misto vyhozeni vyjimky:

```typescript
logic.evaluateExpression({ $year: 'not-a-date' }, ctx);  // null
logic.evaluateExpression(
  { $daysBetween: ['invalid', '2024-01-01'] },
  ctx,
);  // null
logic.evaluateExpression(
  { $dateAdd: ['bad-date', 1, 'day'] },
  ctx,
);  // null
```

## Agregacni (5 operatoru)

Agregacni operatory pracuji se skupinami zaznamu prostrednictvim kontextove promenne `$group`. Primarne se pouzivaji v odvozenych pohledech s `groupBy`.

| Operator | Tvar | Popis |
|----------|------|-------|
| `$sum` | `'fieldName'` | Soucet hodnot pole ve skupine |
| `$avg` | `'fieldName'` | Prumer hodnot pole |
| `$min` | `'fieldName'` | Minimalni hodnota |
| `$max` | `'fieldName'` | Maximalni hodnota |
| `$count` | `'*'` nebo `'fieldName'` | Pocet zaznamu nebo ne-null hodnot |

### Priklady

Agregacni operatory ocekavaji promennou `$group` v kontextu obsahujici seskupene zaznamy:

```typescript
const groupCtx = {
  record: {},
  vars: {
    $group: [
      { amount: 100, category: 'A' },
      { amount: 250, category: 'A' },
      { amount: 150, category: 'A' },
    ],
  },
};

logic.evaluateExpression({ $sum: 'amount' }, groupCtx);    // 500
logic.evaluateExpression({ $avg: 'amount' }, groupCtx);    // 166.666…
logic.evaluateExpression({ $min: 'amount' }, groupCtx);    // 100
logic.evaluateExpression({ $max: 'amount' }, groupCtx);    // 250
logic.evaluateExpression({ $count: '*' }, groupCtx);       // 3
```

> **Poznamka:** Kontexty `$group` obvykle nerucne nevytvari. ViewManager je sestavuje automaticky, kdyz pouzijete `groupBy` v odvozenem pohledu. Viz [kapitola o agregacich](../07-aggregations/01-groupby-basics.md).

### Prazdne skupiny

```typescript
const emptyCtx = { record: {}, vars: { $group: [] } };

logic.evaluateExpression({ $sum: 'amount' }, emptyCtx);    // 0
logic.evaluateExpression({ $avg: 'amount' }, emptyCtx);    // 0
logic.evaluateExpression({ $min: 'amount' }, emptyCtx);    // undefined
logic.evaluateExpression({ $max: 'amount' }, emptyCtx);    // undefined
logic.evaluateExpression({ $count: '*' }, emptyCtx);       // 0
```

## Rychly prehled

| Kategorie | Operatory | Pocet |
|-----------|-----------|-------|
| Aritmeticke | `$add`, `$subtract`, `$multiply`, `$divide`, `$mod`, `$abs`, `$round`, `$floor`, `$ceil` | 9 |
| Porovnavaci | `$eq`, `$neq`, `$gt`, `$gte`, `$lt`, `$lte`, `$between`, `$in` | 8 |
| Logicke | `$and`, `$or`, `$not`, `$cond` | 4 |
| Retezcove | `$concat`, `$upper`, `$lower`, `$length`, `$trim`, `$substring` | 6 |
| Datumove | `$now`, `$year`, `$month`, `$day`, `$daysBetween`, `$dateAdd` | 6 |
| Agregacni | `$sum`, `$avg`, `$min`, `$max`, `$count` | 5 |
| **Celkem** | | **38** |

## Cviceni

Mame zaznam s poli `price`, `quantity`, `discount` (0–1), `taxRate` (0–1), `customerName` a `orderDate`. Napiste vyrazy pro:

1. **Cista castka**: `price * quantity * (1 - discount)`
2. **Hruba castka**: cista castka * (1 + taxRate), zaokrouhlena na 2 desetinna mista
3. **Je drahe**: `true` pokud hruba castka > 1000, jinak `false`
4. **Stitek objednavky**: `"Order for <JMENOZAKAZNIKA>"` (jmeno zakaznika velkymi pismeny)
5. **Datum splatnosti**: 30 dnu po orderDate

<details>
<summary>Reseni</summary>

**1. Cista castka:**
```json
{
  "$multiply": [
    { "$multiply": ["$price", "$quantity"] },
    { "$subtract": [1, "$discount"] }
  ]
}
```

**2. Hruba castka (zaokrouhlena):**
```json
{
  "$round": [
    {
      "$multiply": [
        {
          "$multiply": [
            { "$multiply": ["$price", "$quantity"] },
            { "$subtract": [1, "$discount"] }
          ]
        },
        { "$add": [1, "$taxRate"] }
      ]
    },
    2
  ]
}
```

**3. Je drahe:**
```json
{
  "$cond": [
    {
      "$gt": [
        {
          "$round": [
            {
              "$multiply": [
                {
                  "$multiply": [
                    { "$multiply": ["$price", "$quantity"] },
                    { "$subtract": [1, "$discount"] }
                  ]
                },
                { "$add": [1, "$taxRate"] }
              ]
            },
            2
          ]
        },
        1000
      ]
    },
    true,
    false
  ]
}
```

**4. Stitek objednavky:**
```json
{ "$concat": ["Order for ", { "$upper": "$customerName" }] }
```

**5. Datum splatnosti:**
```json
{ "$dateAdd": ["$orderDate", 30, "day"] }
```

</details>

## Shruti

- noex-logic ma **38 vestavnych operatoru** v 6 kategoriich: aritmeticke, porovnavaci, logicke, retezcove, datumove a agregacni
- **Aritmeticke**: null je povazovan za 0; deleni nulou vraci `Infinity` (krome 0/0 → 0)
- **Porovnavaci**: `$eq`/`$neq` pouzivaji striktni rovnost (`===`); `$gt`/`$lt` apod. prevadeji na cisla
- **Logicke**: `$and`, `$or` a `$cond` pouzivaji **vyhodnoceni zkracenym obvodem** — nevyhodnocene vetve se nespousti
- **Retezcove**: null je preveden na `''` (prazdny retezec)
- **Datumove**: neplatna data vraceji `null`; `$dateAdd` podporuje `day`, `month`, `year`, `hour`, `minute`
- **Agregacni**: pracuji s kontextovou promennou `$group`; prazdne skupiny vraceji 0 pro `$sum`/`$avg`/`$count`, `undefined` pro `$min`/`$max`

## Reference API

- [Operators](../../reference/operators.md) — kompletni reference operatoru s typovymi signaturami

---

Dalsi: [Reference poli](./02-reference-poli.md)
