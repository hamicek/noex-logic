# Řetězce závislostí

Vypočítané položky mohou záviset na jiných vypočítaných položkách. Když `profit` čte `sellingPrice` a `sellingPrice` čte `costPrice` a `marginPercent`, systém je potřebuje vypočítat ve správném pořadí. Tato kapitola vysvětluje, jak funguje topologické řazení, co se stane, když závislosti tvoří cyklus, a jak se chovají víceúrovňové řetězce.

## Co se naučíte

- Rozdíl mezi zdrojovými a vypočítanými závislostmi
- Jak topologické řazení určuje pořadí výpočtu (Kahnův algoritmus)
- Jak systém detekuje a hlásí cyklické závislosti
- Jak funguje víceúrovňové řetězení závislostí v praxi
- Graf závislostí jako mentální model

## Zdrojové vs. vypočítané závislosti

Když vypíšete pole v `depends`, spadají do dvou kategorií:

| Kategorie | Příklad | Co to znamená |
|-----------|---------|---------------|
| **Zdrojová závislost** | `qty`, `price` | Běžné pole uložené v záznamu |
| **Vypočítaná závislost** | `subtotal`, `profit` | Jiná vypočítaná položka definovaná ve stejném volání `defineComputed()` |

Systém s nimi zachází odlišně:

- **Zdrojové závislosti** určují, kdy se spouští přepočet (vložení nebo aktualizace daného pole)
- **Vypočítané závislosti** určují pořadí výpočtu (tato položka musí být vypočtena až po té, na které závisí)

```typescript
await logic.defineComputed('orders', {
  subtotal: {
    depends: ['qty', 'unitPrice'],    // zdrojové záv. → trigger při změně qty/unitPrice
    expr: { $multiply: ['$qty', '$unitPrice'] },
  },
  tax: {
    depends: ['subtotal', 'taxRate'],  // subtotal = vypoč. záv., taxRate = zdrojová záv.
    expr: { $round: [{ $multiply: ['$subtotal', { $divide: ['$taxRate', 100] }] }, 2] },
  },
  total: {
    depends: ['subtotal', 'tax'],      // obě jsou vypočítané záv.
    expr: { $add: ['$subtotal', '$tax'] },
  },
});
```

```text
  Zdrojová pole:      qty, unitPrice, taxRate
  Vypočítané položky: subtotal → tax → total

  Graf závislostí:
  ┌──────────┐     ┌──────────┐     ┌──────────┐
  │   qty    │────▶│ subtotal │────▶│   tax    │
  └──────────┘     └──────────┘     └──────────┘
  ┌──────────┐          │                │
  │unitPrice │──────────┘                │
  └──────────┘                           ▼
  ┌──────────┐                     ┌──────────┐
  │ taxRate  │────────────────────▶│  total   │
  └──────────┘                     └──────────┘
                                        ▲
                              subtotal ──┘
```

## Topologické řazení

Systém používá **Kahnův algoritmus** k nalezení platného pořadí výpočtu. Algoritmus:

1. Spočítá, kolik vypočítaných závislostí každá položka má (její **in-degree**)
2. Začne s položkami, které mají in-degree 0 (pouze zdrojové závislosti)
3. Zpracovává je jednu po druhé, snižuje in-degree jejich závislých položek
4. Když in-degree položky dosáhne 0, je připravena ke zpracování

Pro příklad výše:

```text
  Položka    In-degree    Závisí na (pouze vypočítané)
  subtotal   0            (žádné — qty a unitPrice jsou zdrojová pole)
  tax        1            subtotal
  total      2            subtotal, tax

  Pořadí zpracování:
  1. subtotal (in-degree 0) → snížení tax, total
  2. tax (in-degree nyní 0) → snížení total
  3. total (in-degree nyní 0)

  Výsledek: [subtotal, tax, total]
```

Položky nemusíte definovat ve správném pořadí — systém je seřadí bez ohledu na to:

```typescript
// Tyto produkují stejné pořadí výpočtu
await logic.defineComputed('orders', {
  total:    { depends: ['subtotal', 'tax'], expr: ... },    // uvedeno první
  subtotal: { depends: ['qty', 'unitPrice'], expr: ... },   // uvedeno druhé
  tax:      { depends: ['subtotal', 'taxRate'], expr: ... }, // uvedeno třetí
});
// Pořadí výpočtu: subtotal → tax → total (stejné jako předtím)
```

## Detekce cyklů

Pokud vypočítané položky tvoří cyklus — A závisí na B, B závisí na C, C závisí na A — systém nemůže určit platné pořadí. Toto je detekováno během `defineComputed()` a vyhodí se `CyclicDependencyError`:

```typescript
import { CyclicDependencyError } from '@hamicek/noex-logic';

try {
  await logic.defineComputed('broken', {
    a: { depends: ['b'], expr: { $add: ['$b', 1] } },
    b: { depends: ['c'], expr: { $add: ['$c', 1] } },
    c: { depends: ['a'], expr: { $add: ['$a', 1] } },
  });
} catch (err) {
  if (err instanceof CyclicDependencyError) {
    console.log(err.message);
    // "Cyclic dependency detected among computed fields: a, b, c"
    console.log(err.fields);
    // ['a', 'b', 'c']
  }
}
```

```text
  Detekce cyklů:
  ┌───┐     ┌───┐     ┌───┐
  │ a │────▶│ b │────▶│ c │
  └───┘     └───┘     └───┘
    ▲                    │
    └────────────────────┘
    CyclicDependencyError!
```

`CyclicDependencyError` má vlastnost `fields` obsahující seznam všech položek zapojených do cyklu. To vám pomůže identifikovat, kterou závislost přerušit.

### Částečné cykly

Pokud pouze některé položky tvoří cyklus, hlášeny jsou jen tyto. Položky mimo cyklus jsou v pořádku:

```typescript
try {
  await logic.defineComputed('mixed', {
    ok:   { depends: ['x'], expr: '$x' },               // žádné vypočítané záv.
    bad1: { depends: ['bad2'], expr: { $add: ['$bad2', 1] } },
    bad2: { depends: ['bad1'], expr: { $add: ['$bad1', 1] } },
  });
} catch (err) {
  console.log((err as CyclicDependencyError).fields);
  // ['bad1', 'bad2'] — 'ok' není v cyklu
}
```

Nicméně celé volání `defineComputed()` selže — žádné položky nejsou zaregistrovány, včetně těch platných.

## Víceúrovňové řetězce v praxi

Zde je příklad z praxe: HR mzdový systém se 4-úrovňovým řetězcem závislostí.

```typescript
await logic.defineComputed('employees', {
  // Úroveň 1: hrubý plat z hodin a sazby
  grossSalary: {
    depends: ['hoursWorked', 'hourlyRate'],
    expr: { $multiply: ['$hoursWorked', '$hourlyRate'] },
  },
  // Úroveň 2: daň z hrubého (zjednodušená 20% paušální daň)
  taxAmount: {
    depends: ['grossSalary'],
    expr: { $round: [{ $multiply: ['$grossSalary', 0.2] }, 2] },
  },
  // Úroveň 2: pojištění z hrubého (zjednodušené 11%)
  insuranceAmount: {
    depends: ['grossSalary'],
    expr: { $round: [{ $multiply: ['$grossSalary', 0.11] }, 2] },
  },
  // Úroveň 3: čistý plat = hrubý - daň - pojištění
  netSalary: {
    depends: ['grossSalary', 'taxAmount', 'insuranceAmount'],
    expr: { $subtract: [{ $subtract: ['$grossSalary', '$taxAmount'] }, '$insuranceAmount'] },
  },
});
```

```text
  Řetězec závislostí:

  hoursWorked ──┐
                ├──▶ grossSalary ──┬──▶ taxAmount ──────┐
  hourlyRate ───┘                  │                     │
                                   ├──▶ insuranceAmount ─┤
                                   │                     │
                                   └─────────────────────┼──▶ netSalary
                                                         │
                                   (grossSalary) ────────┘

  Pořadí výpočtu: grossSalary → taxAmount → insuranceAmount → netSalary
  (taxAmount a insuranceAmount mohou být v libovolném pořadí — oba mají in-degree 1
   a stanou se dostupnými po grossSalary)
```

Když vložíte záznam:

```typescript
const employees = store.bucket('employees');
await employees.insert({
  id: 'e1',
  name: 'Alice',
  hoursWorked: 160,
  hourlyRate: 50,
});
await logic.settle();

const alice = await employees.get('e1') as any;
console.log(alice.grossSalary);     // 8000
console.log(alice.taxAmount);       // 1600
console.log(alice.insuranceAmount); // 880
console.log(alice.netSalary);       // 5520
```

Když aktualizujete hodinovou sazbu:

```typescript
await employees.update('e1', { hourlyRate: 55 });
await logic.settle();

const aliceUpdated = await employees.get('e1') as any;
console.log(aliceUpdated.grossSalary);     // 8800  (160 * 55)
console.log(aliceUpdated.taxAmount);       // 1760  (8800 * 0.2)
console.log(aliceUpdated.insuranceAmount); // 968   (8800 * 0.11)
console.log(aliceUpdated.netSalary);       // 6072  (8800 - 1760 - 968)
```

Všechny čtyři vypočítané položky jsou přepočítány v jednom průchodu, ve správném pořadí.

## Jak přepočet používá virtuální záznam

Během přepočtu systém neukládá mezivýsledky a pak je znovu nenačítá. Místo toho sestavuje **virtuální záznam** — kopii skutečného záznamu, která se aktualizuje při vyhodnocování každé vypočítané položky:

```text
  Záznam: { hoursWorked: 160, hourlyRate: 55 }

  Krok 1: virtualRecord = { hoursWorked: 160, hourlyRate: 55 }
          vyhodnocení grossSalary → 8800
          virtualRecord = { hoursWorked: 160, hourlyRate: 55, grossSalary: 8800 }

  Krok 2: vyhodnocení taxAmount → 1760  (čte grossSalary z virtualRecord)
          virtualRecord = { ..., grossSalary: 8800, taxAmount: 1760 }

  Krok 3: vyhodnocení insuranceAmount → 968
          virtualRecord = { ..., taxAmount: 1760, insuranceAmount: 968 }

  Krok 4: vyhodnocení netSalary → 6072  (čte všechny tři z virtualRecord)

  Finále: store.update(key, { grossSalary: 8800, taxAmount: 1760,
                             insuranceAmount: 968, netSalary: 6072 })
```

To znamená, že na každý záznam je **jedno** volání store.update, ne jedno na každou vypočítanou položku. Všechny vypočítané hodnoty jsou zapsány v jedné dávce.

## Cvičení

Navrhněte vypočítané položky pro bucket `products` se zdrojovými poli `basePrice`, `markupPercent` a `taxPercent`. Definujte:

1. **`markup`**: `basePrice * markupPercent / 100`
2. **`priceBeforeTax`**: `basePrice + markup`
3. **`taxAmount`**: `priceBeforeTax * taxPercent / 100`
4. **`finalPrice`**: `priceBeforeTax + taxAmount`

Nakreslete graf závislostí a určete topologické pořadí. Pak napište volání `defineComputed()`.

<details>
<summary>Řešení</summary>

**Graf závislostí:**

```text
  basePrice ──────┬──▶ markup ──▶ priceBeforeTax ──▶ taxAmount ──▶ finalPrice
  markupPercent ──┘                     │                              ▲
  taxPercent ───────────────────────────┼──▶ taxAmount                 │
                                        └─────────────────────────────┘
```

**Topologické pořadí:** `markup` → `priceBeforeTax` → `taxAmount` → `finalPrice`

```typescript
await logic.defineComputed('products', {
  markup: {
    depends: ['basePrice', 'markupPercent'],
    expr: { $round: [{ $divide: [{ $multiply: ['$basePrice', '$markupPercent'] }, 100] }, 2] },
  },
  priceBeforeTax: {
    depends: ['basePrice', 'markup'],
    expr: { $add: ['$basePrice', '$markup'] },
  },
  taxAmount: {
    depends: ['priceBeforeTax', 'taxPercent'],
    expr: { $round: [{ $divide: [{ $multiply: ['$priceBeforeTax', '$taxPercent'] }, 100] }, 2] },
  },
  finalPrice: {
    depends: ['priceBeforeTax', 'taxAmount'],
    expr: { $add: ['$priceBeforeTax', '$taxAmount'] },
  },
});
```

Pro `{ basePrice: 100, markupPercent: 30, taxPercent: 21 }`:
- `markup` = 30
- `priceBeforeTax` = 130
- `taxAmount` = 27.3
- `finalPrice` = 157.3

</details>

## Shrnutí

- Závislosti jsou dvou druhů: **zdrojové** (běžná pole záznamu) a **vypočítané** (jiné vypočítané položky ve stejné definici)
- Systém používá **Kahnův algoritmus** (topologické řazení) k určení pořadí výpočtu — položky nemusíte definovat ve správném pořadí
- **`CyclicDependencyError`** je vyhozen, pokud položky tvoří kruhovou závislost, s polem `fields` obsahujícím zainteresované položky
- Celé volání `defineComputed()` selže atomicky při cyklu — žádné položky nejsou zaregistrovány
- Víceúrovňové řetězce fungují díky **virtuálnímu záznamu**, který akumuluje vypočítané hodnoty při vyhodnocování každé položky v topologickém pořadí
- Všechny vypočítané hodnoty jsou zapsány do store v **jedné aktualizaci** na záznam

## Reference API

- [Computed Fields](../../reference/computed-fields.md) — `defineComputed()`, `CyclicDependencyError`
- [Dependency Graph](../../reference/dependency-graph.md) — `topologicalSort()`

---

Další: [Životní cyklus přepočtu](./03-zivotni-cyklus-prepoctu.md)
