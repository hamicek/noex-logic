# Reference poli

V predchozich kapitolach jste videli reference poli jako `'$price'`. Vypadaji jednodusse, ale existuje nekolik vzoru a chovani, ktere stoji za to pochopit do hloubky — pristup pres teckovou cestu, zpracovani undefined a kontextove promenne.

## Co se naucite

- Jak jednoduche reference poli vyhodnocuji hodnotu ze zaznamu
- Jak teckove reference pristupuji k vnorenym objektum
- Co se stane, kdyz pole neexistuje (chovani undefined)
- Jak kontextove promenne (`vars`) prekryvaji pole zaznamu
- Rozdil mezi referenci pole a literalovym retezcem

## Jednoduche reference

Reference pole je retezec zacinajici znakem `$`. Cte hodnotu z aktualniho zaznamu:

```typescript
const ctx = { record: { name: 'Alice', age: 30, active: true } };

logic.evaluateExpression('$name', ctx);    // 'Alice'
logic.evaluateExpression('$age', ctx);     // 30
logic.evaluateExpression('$active', ctx);  // true
```

Znak dolaru se odtrhne a zbytek se pouzije jako klic:

```text
  '$name'  →  strip '$'  →  'name'  →  record['name']  →  'Alice'
```

## Teckove reference

Tecka v referenci naviguje do vnorenych objektu:

```typescript
const ctx = {
  record: {
    address: {
      street: 'Main St 42',
      city: 'Prague',
      geo: {
        lat: 50.075,
        lng: 14.437,
      },
    },
  },
};

logic.evaluateExpression('$address.city', ctx);     // 'Prague'
logic.evaluateExpression('$address.street', ctx);   // 'Main St 42'
logic.evaluateExpression('$address.geo.lat', ctx);  // 50.075
```

Kazda tecka rozdeli cestu na segmenty. Vyhodnocovac prochazi strom objektu krok po kroku:

```text
  '$address.geo.lat'
       │
       ├─ record['address']       →  { street: …, city: …, geo: { lat: 50.075, … } }
       ├─ ['address']['geo]       →  { lat: 50.075, lng: 14.437 }
       └─ ['address']['geo']['lat']  →  50.075
```

## Chovani undefined

Kdyz pole neexistuje, vysledek je `undefined` — zadna vyjimka se nevyhodi:

```typescript
const ctx = { record: { name: 'Alice' } };

logic.evaluateExpression('$missing', ctx);  // undefined
```

Totez plati pro prerusene cesty — pokud je jakykoli segment v teckove ceste `null`, `undefined` nebo neni objekt, vysledek je `undefined`:

```typescript
const ctx = { record: { name: 'Alice' } };

// 'address' neexistuje, takze 'address.city' je undefined
logic.evaluateExpression('$address.city', ctx);  // undefined

// I hluboce vnorene prerusene cesty
logic.evaluateExpression('$a.b.c.d', ctx);  // undefined
```

```typescript
const ctx = { record: { address: null } };

// address je null, nelze pristupovat k .city
logic.evaluateExpression('$address.city', ctx);  // undefined
```

### Undefined v operatorech

Kdyz `undefined` vstoupi do operatoru, chova se jako jine nepravdive hodnoty:

```typescript
const ctx = { record: {} };

// Aritmetika: undefined → 0
logic.evaluateExpression({ $add: ['$missing', 5] }, ctx);  // 5

// Retezce: undefined → ''
logic.evaluateExpression(
  { $concat: ['Hello ', '$missing', '!'] },
  ctx,
);  // 'Hello !'

// Porovnani: undefined === undefined
logic.evaluateExpression({ $eq: ['$a', '$b'] }, ctx);  // true (obe undefined)
```

## Kontextove promenne

`EvalContext` ma volitelne pole `vars`. Promenne jsou pristupne pres `$`-prefixovane reference, stejne jako pole zaznamu:

```typescript
const ctx = {
  record: { price: 100 },
  vars: { taxRate: 0.21, label: 'Premium' },
};

logic.evaluateExpression('$taxRate', ctx);  // 0.21 (z vars)
logic.evaluateExpression('$label', ctx);    // 'Premium' (z vars)
logic.evaluateExpression('$price', ctx);    // 100 (ze zaznamu)
```

### Vars maji prednost

Kdyz klic existuje v obou — `vars` i `record` — `vars` vyhrava:

```typescript
const ctx = {
  record: { multiplier: 2 },
  vars: { multiplier: 10 },
};

logic.evaluateExpression('$multiplier', ctx);  // 10 (vars prekryva record)
```

Takto system vklada specialni hodnoty — napriklad promennou `$group` pouzivnaou agregacnimi operatory:

```typescript
const ctx = {
  record: {},
  vars: {
    $group: [
      { amount: 100 },
      { amount: 200 },
    ],
  },
};

logic.evaluateExpression({ $sum: 'amount' }, ctx);  // 300
```

## Reference pole vs literalovy retezec

Casty zdroj zameny: retezce s `$` jsou reference, retezce bez `$` jsou literaly:

```typescript
const ctx = { record: { name: 'Alice' } };

logic.evaluateExpression('$name', ctx);  // 'Alice' (hodnota pole)
logic.evaluateExpression('name', ctx);   // 'name'  (samotny retezec)
```

Tento rozdil je dulezity vsude — v argumentech operatoru, castech `$concat` a vetvich `$cond`:

```typescript
const ctx = { record: { status: 'active' } };

// $eq porovnava HODNOTU status s RETEZCEM 'active'
logic.evaluateExpression({ $eq: ['$status', 'active'] }, ctx);  // true

// Pokud omylem date $ na obe strany:
logic.evaluateExpression({ $eq: ['$status', '$active'] }, ctx);
// Porovnava record.status ('active') s record.active (undefined) → false
```

## Kompletni priklad: Prace s vnorernymi objekty

Priklad z praxe pracujici s vnorenym zaznamem zakaznika:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start();
  const logic = await Logic.start({ store });

  const customer = {
    record: {
      name: 'Acme Corp',
      contact: {
        email: 'info@acme.com',
        phone: '+420 123 456 789',
        address: {
          city: 'Prague',
          country: 'CZ',
        },
      },
      billing: {
        plan: 'enterprise',
        monthlyRate: 999,
        discount: 0.15,
      },
    },
  };

  // Pristup k vnorenym polim
  const city = logic.evaluateExpression('$contact.address.city', customer);
  console.log('City:', city);  // 'Prague'

  // Pouziti vnorenych poli ve vyrazech
  const effectiveRate = logic.evaluateExpression(
    {
      $round: [
        { $multiply: [
          '$billing.monthlyRate',
          { $subtract: [1, '$billing.discount'] },
        ]},
        2,
      ],
    },
    customer,
  );
  console.log('Effective rate:', effectiveRate);  // 849.15

  // Podminka na zaklade vnoreneho pole
  const tier = logic.evaluateExpression(
    { $cond: [
      { $eq: ['$billing.plan', 'enterprise'] },
      'Priority Support',
      'Standard Support',
    ]},
    customer,
  );
  console.log('Support:', tier);  // 'Priority Support'

  // Kombinace poli z ruznych urovni vnoreni
  const summary = logic.evaluateExpression(
    { $concat: [
      '$name',
      ' (',
      '$contact.address.city',
      ', ',
      '$contact.address.country',
      ')',
    ]},
    customer,
  );
  console.log('Summary:', summary);  // 'Acme Corp (Prague, CZ)'

  await logic.destroy();
  await store.stop();
}

main();
```

## Cviceni

Mame nasledujici kontext:

```typescript
const ctx = {
  record: {
    user: {
      name: 'Bob',
      settings: {
        theme: 'dark',
        language: 'en',
      },
    },
    order: {
      items: 3,
      total: 150,
    },
  },
  vars: {
    shippingCost: 9.99,
    freeShippingThreshold: 100,
  },
};
```

Napiste vyrazy pro:

1. **Tema uzivatele**: prectete `user.settings.theme`
2. **Celkova castka**: `order.total + shippingCost` (z vars)
3. **Doprava zdarma?**: `true` pokud `order.total >= freeShippingThreshold`, jinak `false`
4. **Pozdrav**: `"Hello, Bob! Your order: 3 items"` (pouzijte `$concat` s vnnorenymi referencemi)

<details>
<summary>Reseni</summary>

**1. Tema uzivatele:**
```json
"$user.settings.theme"
```
Vysledek: `'dark'`

**2. Celkova castka:**
```json
{ "$add": ["$order.total", "$shippingCost"] }
```
Vysledek: `159.99`

**3. Doprava zdarma?:**
```json
{
  "$cond": [
    { "$gte": ["$order.total", "$freeShippingThreshold"] },
    true,
    false
  ]
}
```
Vysledek: `true` (150 >= 100)

**4. Pozdrav:**
```json
{ "$concat": ["Hello, ", "$user.name", "! Your order: ", "$order.items", " items"] }
```
Vysledek: `'Hello, Bob! Your order: 3 items'`

</details>

## Shrnuti

- Reference poli zacinaji znakem `$` — `'$name'` cte `record.name`
- Teckove reference naviguji do vnorenych objektu — `'$address.city'` cte `record.address.city`
- Chybejici pole vraceji `undefined` — zadna vyjimka se nevyhodi
- Prerusene cesty (null nebo neobjektovy mezikrok) take vraceji `undefined`
- `vars` v `EvalContext` poskytuji dalsi promenne pristupne pres `$`-prefixovane reference
- Kdyz klic existuje v obou — `vars` i `record` — `vars` maji prednost
- Retezce bez `$` jsou literalove retezce, ne reference poli — `'name'` ≠ `'$name'`

## Reference API

- [Expression Evaluator](../../reference/expression-evaluator.md) — `evaluateExpression()`, `Expression`, `EvalContext`

---

Dalsi: [Vnoreni a skladani](./03-vnoreni-a-skladani.md)
