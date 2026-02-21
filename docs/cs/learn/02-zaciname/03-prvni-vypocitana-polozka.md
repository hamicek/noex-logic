# První vypočítaná položka

Výrazy můžete vyhodnocovat průběžně, ale skutečná síla přichází s vypočítanými položkami — hodnotami, které se **automaticky počítají a aktualizují** kdykoli se změní jejich závislosti. V této kapitole definujete svou první vypočítanou položku, vložíte záznamy a budete sledovat, jak systém za vás přepočítává hodnoty.

## Co se naučíte

- Co je `ComputedFieldDefinition`: `depends` + `expr`
- Jak definovat vypočítané položky pomocí `logic.defineComputed()`
- Jak funguje automatický přepočet při vložení a aktualizaci
- Proč je `settle()` nezbytný před čtením vypočítaných hodnot
- Jak odebrat vypočítané položky pomocí `logic.dropComputed()`

## Problém

Představte si záznam položky s `quantity` a `unitPrice`. Chcete pole `total`, které je vždy `quantity * unitPrice`. Bez vypočítaných položek musí každá code path, která vkládá nebo aktualizuje záznam, pamatovat na výpočet `total`:

```typescript
// Každé vložení musí total počítat ručně
await items.insert({
  id: '1',
  quantity: 5,
  unitPrice: 10,
  total: 5 * 10,  // ručně
});

// Každá aktualizace musí total přepočítat
await items.update('1', {
  quantity: 8,
  total: 8 * 10,  // ručně — snadné zapomenout
});
```

S vypočítanými položkami vzorec deklarujete jednou a systém se o to postará všude.

## Definice vypočítané položky

Definice vypočítané položky má dvě části:

| Pole | Typ | Účel |
|------|-----|------|
| `depends` | `string[]` | Která pole záznamu spouštějí přepočet |
| `expr` | `Expression` | JSON výraz k vyhodnocení |

Vypočítané položky pro bucket registrujete pomocí `logic.defineComputed()`:

```typescript
await logic.defineComputed('items', {
  total: {
    depends: ['quantity', 'unitPrice'],
    expr: { $multiply: ['$quantity', '$unitPrice'] },
  },
});
```

Toto říká systému: „Pro každý záznam v bucketu `items` vypočítej `total` jako `quantity * unitPrice`. Přepočítej kdykoli se změní `quantity` nebo `unitPrice`."

Můžete definovat více vypočítaných položek najednou:

```typescript
await logic.defineComputed('items', {
  subtotal: {
    depends: ['quantity', 'unitPrice'],
    expr: { $multiply: ['$quantity', '$unitPrice'] },
  },
  label: {
    depends: ['name', 'quantity'],
    expr: { $concat: ['$name', ' x', '$quantity'] },
  },
});
```

## Automatický přepočet

Jakmile jsou vypočítané položky definovány, systém naslouchá událostem bucketu a přepočítává automaticky.

### Při vložení

Když vložíte záznam, všechny vypočítané položky pro daný bucket se vyhodnotí a záznam se aktualizuje vypočítanými hodnotami:

```text
  store.bucket('items').insert({ id: '1', quantity: 5, unitPrice: 10 })
        │
        ▼
  Store vloží záznam
  Store emituje událost 'inserted'
        │
        ▼
  ComputedManager přijme událost
  Vyhodnotí: { $multiply: ['$quantity', '$unitPrice'] }
  se záznamem { quantity: 5, unitPrice: 10 }
  Výsledek: 50
        │
        ▼
  store.bucket('items').update('1', { total: 50 })
        │
        ▼
  Záznam je nyní: { id: '1', quantity: 5, unitPrice: 10, total: 50 }
```

### Při aktualizaci

Když aktualizujete záznam, systém zkontroluje, zda se změnilo některé pole závislosti. Pokud ano, přepočítá:

```text
  store.bucket('items').update('1', { quantity: 8 })
        │
        ▼
  'quantity' je v depends: ['quantity', 'unitPrice']
        │
        ▼
  Přepočet: 8 * 10 = 80
  store.bucket('items').update('1', { total: 80 })
```

Pokud aktualizujete pole, které **není** závislostí, žádný přepočet se nekoná:

```typescript
// Aktualizace 'name' nespouští přepočet 'total'
// protože 'name' není v depends: ['quantity', 'unitPrice']
await items.update('1', { name: 'Gadget' });
// total zůstává 80 — žádná zbytečná práce
```

## Vzor settle()

Přepočet vypočítaných položek je **asynchronní**. Po vložení nebo aktualizaci není vypočítaná hodnota k dispozici okamžitě — zpracuje se v dalším microtasku. Použijte `settle()` pro čekání:

```typescript
await store.bucket('items').insert({
  id: '1',
  quantity: 5,
  unitPrice: 10,
});

// ❌ Nespolehlivé — přepočet ještě nemusel skončit
const record = await store.bucket('items').get('1');
// record.total může být stále undefined!

// ✓ Správně — počkejte na přepočet
await logic.settle();
const record2 = await store.bucket('items').get('1');
// record2.total je garantovaně 50
```

Tento vzor je nezbytný v testech. V produkci reaktivní odběry řeší časování přirozeně.

## Odebrání vypočítaných položek

Pro odebrání vypočítaných položek z bucketu použijte `dropComputed()`:

```typescript
const dropped = await logic.dropComputed('items');
console.log(dropped); // true (položky byly definovány a nyní jsou odebrány)

// Opětovné volání vrátí false — nic k odebrání
const again = await logic.dropComputed('items');
console.log(again); // false
```

Po odebrání nové vložení a aktualizace již nespouštějí přepočet. Existující vypočítané hodnoty v záznamech zůstávají nezměněny — jsou nyní jen běžná pole.

## Kompletní příklad: Jednoduchý e-shop

Kompletní, funkční příklad s produktovým katalogem a vypočítanými cenami:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  // 1. Spuštění store a logic
  const store = await Store.start({ name: 'eshop' });
  const logic = await Logic.start({ store });

  // 2. Definice bucketu products
  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:            { type: 'string', required: true },
      name:          { type: 'string', required: true },
      costPrice:     { type: 'number', required: true },
      marginPercent: { type: 'number', required: true },
    },
  });

  // 3. Definice vypočítaných položek
  await logic.defineComputed('products', {
    // Prodejní cena: costPrice * (1 + margin/100)
    sellingPrice: {
      depends: ['costPrice', 'marginPercent'],
      expr: {
        $round: [
          { $multiply: [
            '$costPrice',
            { $add: [1, { $divide: ['$marginPercent', 100] }] },
          ]},
          2,
        ],
      },
    },
    // Zisk na kus: sellingPrice - costPrice
    profit: {
      depends: ['sellingPrice', 'costPrice'],
      expr: {
        $round: [
          { $subtract: ['$sellingPrice', '$costPrice'] },
          2,
        ],
      },
    },
  });

  const products = store.bucket('products');

  // 4. Vložení produktů — vypočítané položky se spočítají automaticky
  await products.insert({
    id: 'p1',
    name: 'Basic Widget',
    costPrice: 100,
    marginPercent: 30,
  });

  await products.insert({
    id: 'p2',
    name: 'Pro Widget',
    costPrice: 250,
    marginPercent: 40,
  });

  await logic.settle();

  // 5. Čtení vypočítaných hodnot
  const p1 = await products.get('p1');
  console.log(`${(p1 as any).name}: cost=${(p1 as any).costPrice}, ` +
    `selling=${(p1 as any).sellingPrice}, profit=${(p1 as any).profit}`);
  // Basic Widget: cost=100, selling=130, profit=30

  const p2 = await products.get('p2');
  console.log(`${(p2 as any).name}: cost=${(p2 as any).costPrice}, ` +
    `selling=${(p2 as any).sellingPrice}, profit=${(p2 as any).profit}`);
  // Pro Widget: cost=250, selling=350, profit=100

  // 6. Aktualizace ceny — všechny vypočítané položky se přepočtou automaticky
  await products.update('p1', { costPrice: 120 });
  await logic.settle();

  const p1Updated = await products.get('p1');
  console.log(`Updated: selling=${(p1Updated as any).sellingPrice}, ` +
    `profit=${(p1Updated as any).profit}`);
  // Updated: selling=156, profit=36

  // 7. Aktualizace marže — přepočítá sellingPrice, pak následuje profit
  await products.update('p2', { marginPercent: 50 });
  await logic.settle();

  const p2Updated = await products.get('p2');
  console.log(`Updated: selling=${(p2Updated as any).sellingPrice}, ` +
    `profit=${(p2Updated as any).profit}`);
  // Updated: selling=375, profit=125

  // 8. Úklid
  await logic.destroy();
  await store.stop();
}

main();
```

Všimněte si, jak `profit` závisí na `sellingPrice`, což je samo o sobě vypočítaná položka. Systém automaticky určí správné pořadí výpočtu: nejprve `sellingPrice`, pak `profit`.

## Cvičení

Vytvořte nastavení vypočítaných položek pro bucket `employees` s poli `hoursWorked`, `hourlyRate` a `overtimeHours`. Definujte tři vypočítané položky:

1. **`basePay`**: `hoursWorked * hourlyRate`
2. **`overtimePay`**: `overtimeHours * hourlyRate * 1.5`
3. **`totalPay`**: `basePay + overtimePay`

Napište volání `defineComputed()`. Věnujte pozornost pořadí závislostí — `totalPay` závisí na vypočítaných položkách, ne na zdrojových polích.

<details>
<summary>Řešení</summary>

```typescript
await logic.defineComputed('employees', {
  basePay: {
    depends: ['hoursWorked', 'hourlyRate'],
    expr: { $multiply: ['$hoursWorked', '$hourlyRate'] },
  },
  overtimePay: {
    depends: ['overtimeHours', 'hourlyRate'],
    expr: { $multiply: [{ $multiply: ['$overtimeHours', '$hourlyRate'] }, 1.5] },
  },
  totalPay: {
    depends: ['basePay', 'overtimePay'],
    expr: { $add: ['$basePay', '$overtimePay'] },
  },
});
```

**Klíčové body:**

- `basePay` a `overtimePay` závisí pouze na zdrojových polích — mohou se počítat v libovolném pořadí vůči sobě navzájem.
- `totalPay` závisí na `basePay` a `overtimePay` — systém to detekuje a vypočítá ho jako poslední.
- Pokud vložíte `{ hoursWorked: 40, hourlyRate: 25, overtimeHours: 5 }`, po `settle()`:
  - `basePay` = 40 * 25 = 1000
  - `overtimePay` = 5 * 25 * 1.5 = 187.5
  - `totalPay` = 1000 + 187.5 = 1187.5

</details>

## Shrnutí

- **Vypočítaná položka** má `depends` (která pole spouštějí přepočet) a `expr` (JSON výraz k vyhodnocení)
- `logic.defineComputed(bucket, fields)` registruje vypočítané položky pro bucket
- Přepočet probíhá **automaticky** při vložení a když se aktualizuje pole závislosti
- Aktualizace polí mimo závislosti **nespouštějí** přepočet — žádná zbytečná práce
- Vypočítané položky mohou záviset na jiných vypočítaných položkách — systém je řadí topologicky
- `settle()` čeká na všechny probíhající přepočty — **nezbytné** před čtením vypočítaných hodnot v testech
- `dropComputed(bucket)` odstraní definice vypočítaných položek — existující hodnoty v záznamech zůstávají
- Přepočet je **asynchronní** — aktualizace vypočítané hodnoty proběhne v dalším microtasku po původní mutaci

## API Reference

- [Computed Fields](../../reference/computed-fields.md) — `defineComputed()`, `dropComputed()`, `ComputedFieldDefinition`

---

Další: [Kategorie operátorů](../03-vyrazovy-jazyk/01-kategorie-operatoru.md)
