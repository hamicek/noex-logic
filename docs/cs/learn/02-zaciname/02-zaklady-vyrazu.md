# Základy výrazů

Výrazy jsou základem všeho v noex-logic. Každá vypočítaná položka, každý filtr pohledu, každé omezení — všechny používají stejný výrazový jazyk. V této kapitole se naučíte, jak výrazy fungují, od jednoduchých literálů po vnořené stromy operátorů.

## Co se naučíte

- Tři typy výrazů: literály, reference polí a operátory
- Jak `EvalContext` poskytuje data výrazům
- Jak reference s tečkovou cestou přistupují k vnořeným objektům
- Jak se operátory vnořují do složitých výpočtů
- Jak sestavit funkční kalkulačku objednávek s výrazy

## Typy výrazů

Každý výraz je jednou ze tří věcí:

```text
Expression
    │
    ├── Literal        42, 'hello', true, null
    │
    ├── Field Ref      '$price', '$address.city'
    │
    └── Operator       { $add: ['$price', '$tax'] }
```

### Literály

Literál je prostá JavaScriptová hodnota. Vyhodnotí se sám na sebe:

```typescript
logic.evaluateExpression(42, { record: {} });       // 42
logic.evaluateExpression('hello', { record: {} });  // 'hello'
logic.evaluateExpression(true, { record: {} });     // true
logic.evaluateExpression(null, { record: {} });     // null
```

Literály jsou užitečné jako konstantní hodnoty ve výrazech — například sazba daně `0.21` nebo práh `100`.

### Reference polí

Řetězec začínající `$` čte hodnotu z aktuálního záznamu:

```typescript
const ctx = { record: { price: 100, name: 'Widget' } };

logic.evaluateExpression('$price', ctx);  // 100
logic.evaluateExpression('$name', ctx);   // 'Widget'
```

Pokud pole neexistuje, výsledek je `undefined`:

```typescript
logic.evaluateExpression('$missing', { record: {} });  // undefined
```

**Reference s tečkovou cestou** přistupují k vnořeným objektům:

```typescript
const ctx = {
  record: {
    address: {
      city: 'Prague',
      zip: '11000',
    },
  },
};

logic.evaluateExpression('$address.city', ctx);  // 'Prague'
logic.evaluateExpression('$address.zip', ctx);   // '11000'
logic.evaluateExpression('$address.country', ctx); // undefined
```

**Důležité:** Řetězec *bez* prefixu `$` je literální řetězec, ne reference pole:

```typescript
logic.evaluateExpression('price', ctx);   // 'price'  (samotný řetězec)
logic.evaluateExpression('$price', ctx);  // 100       (hodnota pole)
```

### Operátory

Operátor je objekt s jedním klíčem, kde klíč začíná `$`:

```typescript
{ $add: [10, 5] }       // 15
{ $multiply: [3, 7] }   // 21
{ $upper: '$name' }     // 'WIDGET'
```

Název operátoru určuje, jaký výpočet provést. Hodnota je argument — může to být jeden výraz nebo pole výrazů, v závislosti na operátoru.

## EvalContext

Každý výraz se vyhodnocuje oproti `EvalContext`:

```typescript
interface EvalContext {
  record: Record<string, unknown>;
  vars?: Record<string, unknown>;
}
```

| Pole | Účel |
|------|------|
| `record` | Aktuální záznam — reference polí (`$field`) čtou odtud |
| `vars` | Volitelné extra proměnné — používané pohledy pro skupinový/agregační kontext |

Nejjednodušší kontext je jen záznam:

```typescript
const ctx = { record: { price: 100, qty: 5 } };
logic.evaluateExpression({ $multiply: ['$price', '$qty'] }, ctx);
// 500
```

Proměnné ve `vars` jsou také přístupné přes reference s prefixem `$`. Když klíč existuje jak ve `vars`, tak v `record`, `vars` má přednost:

```typescript
const ctx = {
  record: { price: 100 },
  vars: { discount: 0.1 },
};

logic.evaluateExpression('$discount', ctx);  // 0.1 (z vars)
logic.evaluateExpression('$price', ctx);     // 100 (z record)
```

## Vnořování operátorů

Operátory se mohou vnořovat do libovolné hloubky. Každý argument může být sám literálem, referencí pole nebo dalším operátorem:

```typescript
// Jednoduché: price + tax
{ $add: ['$price', '$tax'] }

// Vnořené: (price + tax) * quantity
{ $multiply: [{ $add: ['$price', '$tax'] }, '$quantity'] }

// Hluboce vnořené: round((price * (1 + taxRate)) * qty, 2)
{
  $round: [
    {
      $multiply: [
        { $multiply: ['$price', { $add: [1, '$taxRate'] }] },
        '$qty',
      ],
    },
    2,
  ],
}
```

Vyhodnocování probíhá zevnitř ven — nejdříve se vyhodnotí nejvnitřnější výrazy:

```text
  Vstup: { $multiply: [{ $add: ['$price', '$tax'] }, '$qty'] }
  Kontext: { record: { price: 100, tax: 21, qty: 3 } }

  Krok 1: vyhodnoť '$price'  →  100
  Krok 2: vyhodnoť '$tax'    →  21
  Krok 3: vyhodnoť $add      →  100 + 21 = 121
  Krok 4: vyhodnoť '$qty'    →  3
  Krok 5: vyhodnoť $multiply →  121 * 3 = 363
```

## Běžné operátory

Zde je rychlý přehled nejpoužívanějších operátorů. Kompletní seznam operátorů je v kapitole o výrazovém jazyce.

### Aritmetické

```typescript
{ $add: ['$a', '$b'] }        // a + b
{ $subtract: ['$a', '$b'] }   // a - b
{ $multiply: ['$a', '$b'] }   // a * b
{ $divide: ['$a', '$b'] }     // a / b
{ $round: ['$value', 2] }     // zaokrouhlení na 2 desetinná místa
```

### Porovnávací

```typescript
{ $eq: ['$status', 'active'] }      // status === 'active'
{ $gt: ['$price', 100] }            // price > 100
{ $between: ['$age', 18, 65] }      // 18 <= age <= 65
{ $in: ['$role', ['admin', 'mod']] } // role je jedním z
```

### Logické

```typescript
{ $and: [{ $gt: ['$age', 18] }, { $lt: ['$age', 65] }] }  // obě pravda
{ $or: [{ $eq: ['$role', 'admin'] }, { $eq: ['$role', 'mod'] }] }
{ $not: { $eq: ['$status', 'deleted'] } }
{ $cond: [{ $gt: ['$score', 80] }, 'pass', 'fail'] }  // if/then/else
```

### Řetězcové

```typescript
{ $concat: ['$first', ' ', '$last'] }  // spojení řetězců
{ $upper: '$name' }                     // VELKÁ PÍSMENA
{ $lower: '$name' }                     // malá písmena
{ $trim: '$input' }                     // oříznutí mezer
```

## Kompletní příklad: Kalkulačka objednávek

Kompletní příklad demonstrující všechny typy výrazů — literály, reference polí, vnořování a různé kategorie operátorů:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start();
  const logic = await Logic.start({ store });

  // Záznam objednávky
  const order = {
    record: {
      product: 'Widget Pro',
      unitPrice: 249.90,
      quantity: 3,
      taxRate: 0.21,
      discount: 0.10,
    },
  };

  // 1. Mezisoučet: unitPrice * quantity
  const subtotal = logic.evaluateExpression(
    { $multiply: ['$unitPrice', '$quantity'] },
    order,
  );
  console.log('Subtotal:', subtotal); // 749.7

  // 2. Částka slevy: subtotal * discount
  const discountAmt = logic.evaluateExpression(
    { $multiply: [
      { $multiply: ['$unitPrice', '$quantity'] },
      '$discount',
    ]},
    order,
  );
  console.log('Discount:', discountAmt); // 74.97

  // 3. Cena po slevě
  const afterDiscount = logic.evaluateExpression(
    { $subtract: [
      { $multiply: ['$unitPrice', '$quantity'] },
      { $multiply: [
        { $multiply: ['$unitPrice', '$quantity'] },
        '$discount',
      ]},
    ]},
    order,
  );
  console.log('After discount:', afterDiscount); // 674.73

  // 4. Celkem s daní, zaokrouhleno na 2 desetinná místa
  const total = logic.evaluateExpression(
    {
      $round: [
        {
          $multiply: [
            { $subtract: [
              { $multiply: ['$unitPrice', '$quantity'] },
              { $multiply: [
                { $multiply: ['$unitPrice', '$quantity'] },
                '$discount',
              ]},
            ]},
            { $add: [1, '$taxRate'] },
          ],
        },
        2,
      ],
    },
    order,
  );
  console.log('Total with tax:', total); // 816.42

  // 5. Formátovaný popis
  const label = logic.evaluateExpression(
    { $concat: ['$product', ' x', '$quantity'] },
    order,
  );
  console.log('Label:', label); // 'Widget Pro x3'

  // 6. Podmíněné dopravné
  const shipping = logic.evaluateExpression(
    { $cond: [
      { $gte: [{ $multiply: ['$unitPrice', '$quantity'] }, 500] },
      'Free',
      'Standard ($9.99)',
    ]},
    order,
  );
  console.log('Shipping:', shipping); // 'Free' (mezisoučet je 749.7 >= 500)

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Napište výrazy (jako JSON objekty) pro následující výpočty. Předpokládejte, že záznam má pole `hours`, `rate`, `overtime` a `name`.

1. **Hrubá mzda**: `hours * rate`
2. **Příplatek za přesčas**: `overtime * rate * 1.5`
3. **Celková mzda**: hrubá mzda + příplatek za přesčas
4. **Popis výplatní pásky**: `"Pay slip: <name>"` (použijte `$concat`)
5. **Nárok na bonus**: `true` pokud celková mzda > 5000, jinak `false` (použijte `$cond` a `$gt`)

<details>
<summary>Řešení</summary>

**1. Hrubá mzda:**
```json
{ "$multiply": ["$hours", "$rate"] }
```

**2. Příplatek za přesčas:**
```json
{ "$multiply": [{ "$multiply": ["$overtime", "$rate"] }, 1.5] }
```

**3. Celková mzda:**
```json
{
  "$add": [
    { "$multiply": ["$hours", "$rate"] },
    { "$multiply": [{ "$multiply": ["$overtime", "$rate"] }, 1.5] }
  ]
}
```

**4. Popis výplatní pásky:**
```json
{ "$concat": ["Pay slip: ", "$name"] }
```

**5. Nárok na bonus:**
```json
{
  "$cond": [
    {
      "$gt": [
        {
          "$add": [
            { "$multiply": ["$hours", "$rate"] },
            { "$multiply": [{ "$multiply": ["$overtime", "$rate"] }, 1.5] }
          ]
        },
        5000
      ]
    },
    true,
    false
  ]
}
```

</details>

## Shrnutí

- Každý výraz je **literál** (`42`), **reference pole** (`'$price'`) nebo **operátor** (`{ $add: [1, 2] }`)
- Reference polí začínají `$` — `'$name'` čte `record.name`, `'$address.city'` čte vnořené cesty
- Řetězce bez `$` jsou literální řetězce, ne reference
- `EvalContext` má `record` (aktuální data) a volitelné `vars` (extra proměnné)
- Operátory se vnořují do libovolné hloubky — vyhodnocování probíhá zevnitř ven
- Běžné kategorie: aritmetické (`$add`, `$multiply`), porovnávací (`$eq`, `$gt`), logické (`$and`, `$cond`), řetězcové (`$concat`, `$upper`)
- Výrazy jsou JSON stromy — strukturované, bezpečné a validovatelné (žádný `eval`, žádný parser)

## API Reference

- [Expression Evaluator](../../reference/expression-evaluator.md) — `evaluateExpression()`, `Expression`, `EvalContext`
- [Operators](../../reference/operators.md) — kompletní reference operátorů

---

Další: [První vypočítaná položka](./03-prvni-vypocitana-polozka.md)
