# Vnoření a skládání

Znáte všech 38 operátorů a víte, jak fungují reference polí. Skutečná síla výrazového jazyka spočívá ve **skládání** operátorů do složitých výpočtů — cenové vzorce, podmínková logika, dynamické štítky. Tato kapitola vám ukáže vzory.

## Co se naučíte

- Jak stavět vícekrokové výpočty s vnořenými operátory
- Vzor `$cond` pro podmínkovou business logiku
- Cenové vzorce z praxe: slevy, daň a zaokrouhlování
- Dynamické štítky kombinující řetězcové a aritmetické operátory
- Jak udržet složité výrazy čitelné

## Princip skládání

Každý argument operátoru může být:

1. **Literál**: `42`, `'active'`, `true`, `null`
2. **Reference pole**: `'$price'`, `'$address.city'`
3. **Další operátor**: `{ $add: ['$a', '$b'] }`

To znamená, že jakýkoli výraz může obsahovat jakýkoli jiný výraz. Neexistuje žádný speciální "režim vnoření" — je to stejná rekurzivní struktura až na dno:

```text
  Expression
      │
      ├── Literal
      ├── Field Reference
      └── Operator
            │
            └── arguments are… Expressions!
                    │
                    ├── Literal
                    ├── Field Reference
                    └── Operator
                          └── arguments are… Expressions!
                              └── …and so on
```

## Vzor 1: Vícekrokové výpočty

Rozdělte složité vzorce na koncepční kroky. Každý krok je vnořený operátor:

```typescript
// Vzorec: netPrice = unitPrice * quantity * (1 - discountRate)
// Krok 1: subtotal = unitPrice * quantity
// Krok 2: discountMultiplier = 1 - discountRate
// Krok 3: netPrice = subtotal * discountMultiplier

const netPrice = {
  $multiply: [
    { $multiply: ['$unitPrice', '$quantity'] },       // Krok 1
    { $subtract: [1, '$discountRate'] },               // Krok 2
  ],                                                    // Krok 3 = vnější $multiply
};

logic.evaluateExpression(netPrice, {
  record: { unitPrice: 200, quantity: 3, discountRate: 0.15 },
});
// 200 * 3 * (1 - 0.15) = 600 * 0.85 = 510
```

## Vzor 2: Podmínková logika s $cond

`$cond` je if/then/else výrazů. Přijímá tři argumenty:

```text
  { $cond: [CONDITION, THEN_EXPRESSION, ELSE_EXPRESSION] }
```

Vyhodnocuje se pouze zvolená větev (short-circuit). Použijte ho pro business pravidla:

```typescript
// Doprava zdarma pokud subtotal >= 500, jinak $9.99
const shippingCost = {
  $cond: [
    { $gte: [
      { $multiply: ['$unitPrice', '$quantity'] },
      500,
    ]},
    0,        // zdarma
    9.99,     // standardní
  ],
};
```

### Vnořený $cond (řetězení)

Pro více podmínek vnořte `$cond` do větve else — jako řetězec `if / else if / else`:

```typescript
// Slevová úroveň:
//   quantity >= 100  → 20% sleva
//   quantity >= 50   → 10% sleva
//   quantity >= 10   → 5% sleva
//   jinak            → žádná sleva
const discountRate = {
  $cond: [
    { $gte: ['$quantity', 100] },
    0.20,
    { $cond: [
      { $gte: ['$quantity', 50] },
      0.10,
      { $cond: [
        { $gte: ['$quantity', 10] },
        0.05,
        0,
      ]},
    ]},
  ],
};

logic.evaluateExpression(discountRate, { record: { quantity: 75 } });
// 0.10 (50 ≤ 75 < 100)
```

## Vzor 3: Kompletní cenový vzorec

Kombinace aritmetiky, podmínek a zaokrouhlování do reálného výpočtu fakturační položky:

```typescript
// Fakturační položka: výpočet celkové částky s množstevní slevou a daní
const invoiceLineTotal = {
  $round: [
    {
      $multiply: [
        // Čistá částka: unitPrice * quantity * (1 - sleva)
        {
          $multiply: [
            { $multiply: ['$unitPrice', '$quantity'] },
            {
              $subtract: [
                1,
                // Množstevní sleva
                {
                  $cond: [
                    { $gte: ['$quantity', 100] },
                    0.20,
                    { $cond: [
                      { $gte: ['$quantity', 50] },
                      0.10,
                      { $cond: [
                        { $gte: ['$quantity', 10] },
                        0.05,
                        0,
                      ]},
                    ]},
                  ],
                },
              ],
            },
          ],
        },
        // Daňový násobitel
        { $add: [1, '$taxRate'] },
      ],
    },
    2,  // zaokrouhlení na 2 desetinná místa
  ],
};

logic.evaluateExpression(invoiceLineTotal, {
  record: { unitPrice: 45, quantity: 75, taxRate: 0.21 },
});
// Krok 1: subtotal = 45 * 75 = 3375
// Krok 2: sleva = 10% (75 >= 50)
// Krok 3: čistá částka = 3375 * (1 - 0.10) = 3037.5
// Krok 4: hrubá částka = 3037.5 * 1.21 = 3675.375
// Krok 5: zaokrouhlení = 3675.38
```

## Vzor 4: Dynamické štítky

Řetězcové operátory se kombinují s aritmetickými a podmínkovými operátory pro formátovaný výstup:

```typescript
// Štítek: "Widget Pro x3 — $749.70 (Free shipping)"
const orderLabel = {
  $concat: [
    '$productName',
    ' x',
    '$quantity',
    ' — $',
    { $multiply: ['$unitPrice', '$quantity'] },
    {
      $cond: [
        { $gte: [{ $multiply: ['$unitPrice', '$quantity'] }, 500] },
        ' (Free shipping)',
        '',
      ],
    },
  ],
};

logic.evaluateExpression(orderLabel, {
  record: { productName: 'Widget Pro', unitPrice: 249.90, quantity: 3 },
});
// 'Widget Pro x3 — $749.7 (Free shipping)'
```

## Vzor 5: Datumová business logika

Kombinace datumových operátorů s porovnáními pro časově podmíněná pravidla:

```typescript
// Je faktura po splatnosti? (více než 30 dnů od data vystavení)
const isOverdue = {
  $gt: [
    { $daysBetween: ['$issuedAt', { $now: true }] },
    30,
  ],
};

// Štítek stavu platby
const paymentStatus = {
  $cond: [
    { $eq: ['$paid', true] },
    'Paid',
    {
      $cond: [
        { $gt: [
          { $daysBetween: ['$issuedAt', { $now: true }] },
          30,
        ]},
        'OVERDUE',
        'Pending',
      ],
    },
  ],
};
```

## Tipy pro čitelnost

Složité výrazy se mohou stát špatně čitelnými. Zde je několik strategií:

### 1. Komentujte kroky

Přidejte komentáře v TypeScript kódu pro dokumentaci vzorce:

```typescript
const grossTotal = {
  $round: [
    {
      $multiply: [
        // Čistá částka (po slevě)
        {
          $multiply: [
            { $multiply: ['$unitPrice', '$quantity'] },  // mezisoučet
            { $subtract: [1, '$discount'] },              // slevový faktor
          ],
        },
        // Daňový faktor
        { $add: [1, '$taxRate'] },
      ],
    },
    2,  // 2 desetinná místa
  ],
};
```

### 2. Sestavujte pomocí proměnných

V TypeScriptu extrahujte dílčí výrazy do proměnných:

```typescript
const subtotal = { $multiply: ['$unitPrice', '$quantity'] };

const discountFactor = { $subtract: [1, '$discount'] };

const netAmount = { $multiply: [subtotal, discountFactor] };

const taxFactor = { $add: [1, '$taxRate'] };

const grossTotal = {
  $round: [{ $multiply: [netAmount, taxFactor] }, 2],
};
```

To za běhu vyprodukuje přesně stejný JSON strom, ale čte se mnohem lépe.

### 3. Použijte vypočítané položky pro mezivýsledky

Místo jednoho obrovského výrazu definujte více vypočítaných položek, které na sobě stavějí:

```typescript
await logic.defineComputed('invoiceItems', {
  subtotal: {
    depends: ['unitPrice', 'quantity'],
    expr: { $multiply: ['$unitPrice', '$quantity'] },
  },
  netAmount: {
    depends: ['subtotal', 'discount'],
    expr: { $multiply: ['$subtotal', { $subtract: [1, '$discount'] }] },
  },
  grossTotal: {
    depends: ['netAmount', 'taxRate'],
    expr: { $round: [{ $multiply: ['$netAmount', { $add: [1, '$taxRate'] }] }, 2] },
  },
});
```

Každá vypočítaná položka je malá a zaměřená. Systém se postará o řazení závislostí.

## Kompletní příklad: Kalkulátor fakturační položky

Kompletní příklad kombinující všechny vzory:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start();
  const logic = await Logic.start({ store });

  const line = {
    record: {
      product: 'Ergonomic Keyboard',
      unitPrice: 89.90,
      quantity: 12,
      taxRate: 0.21,
      orderDate: '2024-06-01T00:00:00Z',
    },
  };

  // 1. Mezisoučet
  const subtotal = { $multiply: ['$unitPrice', '$quantity'] };
  console.log(
    'Subtotal:',
    logic.evaluateExpression(subtotal, line),
  );  // 1078.8

  // 2. Slevová sazba (na základě množství)
  const discountRate = {
    $cond: [
      { $gte: ['$quantity', 100] }, 0.20,
      { $cond: [
        { $gte: ['$quantity', 50] }, 0.10,
        { $cond: [
          { $gte: ['$quantity', 10] }, 0.05,
          0,
        ]},
      ]},
    ],
  };
  console.log(
    'Discount rate:',
    logic.evaluateExpression(discountRate, line),
  );  // 0.05

  // 3. Čistá částka
  const netAmount = {
    $multiply: [subtotal, { $subtract: [1, discountRate] }],
  };
  console.log(
    'Net amount:',
    logic.evaluateExpression(netAmount, line),
  );  // 1024.86

  // 4. Hrubá částka (s daní, zaokrouhlená)
  const grossTotal = {
    $round: [
      { $multiply: [netAmount, { $add: [1, '$taxRate'] }] },
      2,
    ],
  };
  console.log(
    'Gross total:',
    logic.evaluateExpression(grossTotal, line),
  );  // 1240.08

  // 5. Doprava
  const shipping = {
    $cond: [
      { $gte: [subtotal, 500] },
      'Free',
      'Standard ($9.99)',
    ],
  };
  console.log(
    'Shipping:',
    logic.evaluateExpression(shipping, line),
  );  // 'Free'

  // 6. Datum splatnosti (30 dnů od objednávky)
  const dueDate = { $dateAdd: ['$orderDate', 30, 'day'] };
  console.log(
    'Due date:',
    logic.evaluateExpression(dueDate, line),
  );  // '2024-07-01T00:00:00.000Z'

  // 7. Štítek
  const label = {
    $concat: [
      '$product',
      ' x',
      '$quantity',
      ' = $',
      { $round: [grossTotal, 2] },
    ],
  };
  console.log(
    'Label:',
    logic.evaluateExpression(label, line),
  );  // 'Ergonomic Keyboard x12 = $1240.08'

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Sestavte kompletní cenový výraz pro předplatitelskou službu. Záznam má: `plan` (`'basic'`, `'pro'`, `'enterprise'`), `users` (číslo) a `annual` (boolean).

Cenová pravidla:
- Basic: $10/uživatel/měsíc, Pro: $25/uživatel/měsíc, Enterprise: $50/uživatel/měsíc
- Roční fakturace má 20% slevu
- Zaokrouhlení na 2 desetinná místa

Napište jeden výraz, který vrátí měsíční náklady.

<details>
<summary>Řešení</summary>

```typescript
const monthlyCost = {
  $round: [
    {
      $multiply: [
        // Cena za uživatele podle plánu
        {
          $cond: [
            { $eq: ['$plan', 'enterprise'] },
            50,
            {
              $cond: [
                { $eq: ['$plan', 'pro'] },
                25,
                10,
              ],
            },
          ],
        },
        // Počet uživatelů
        '$users',
        // Faktor roční slevy
        {
          $cond: [
            { $eq: ['$annual', true] },
            0.80,  // 20% sleva
            1,
          ],
        },
      ],
    },
    2,
  ],
};

// Test:
// { plan: 'pro', users: 10, annual: true }
// → 25 * 10 * 0.80 = 200.00

// { plan: 'basic', users: 3, annual: false }
// → 10 * 3 * 1 = 30.00
```

**Poznámka:** Toto používá vnořený `$multiply` se třemi operandy — `$multiply` přijímá přesně 2 argumenty, takže je potřeba vnoření:

```typescript
const monthlyCost = {
  $round: [
    {
      $multiply: [
        {
          $multiply: [
            // Cena za uživatele
            {
              $cond: [
                { $eq: ['$plan', 'enterprise'] },
                50,
                { $cond: [
                  { $eq: ['$plan', 'pro'] },
                  25,
                  10,
                ]},
              ],
            },
            '$users',
          ],
        },
        // Roční sleva
        { $cond: [{ $eq: ['$annual', true] }, 0.80, 1] },
      ],
    },
    2,
  ],
};
```

</details>

## Shrnutí

- Výrazy jsou **plně skladatelné** — každý argument může být literál, reference pole nebo další operátor
- **Vícekrokové výpočty**: vnořte operátory pro postupné sestavování složitých vzorců
- **Řetězce $cond**: vnořte `$cond` do větve else pro logiku if/else-if/else
- **Dynamické štítky**: kombinujte `$concat` s aritmetickými a podmínkovými operátory
- **Datumová logika**: kombinujte `$daysBetween`, `$now` a `$dateAdd` s porovnáními
- **Čitelnost**: extrahujte dílčí výrazy do TypeScript proměnných, nebo použijte vypočítané položky pro mezivýsledky
- `$multiply` přijímá přesně 2 argumenty — pro 3+ činitelů vnořte více volání `$multiply`

## Reference API

- [Operators](../../reference/operators.md) — kompletní reference operátorů
- [Computed Fields](../../reference/computed-fields.md) — `defineComputed()` pro mezivýsledky

---

Další: [Validace](./04-validace.md)
