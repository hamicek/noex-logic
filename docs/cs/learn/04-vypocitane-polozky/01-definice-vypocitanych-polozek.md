# Definice vypočítaných položek

V [kapitole 2.3](../02-zaciname/03-prvni-vypocitana-polozka.md) jste vytvořili svou první vypočítanou položku a viděli automatický přepočet v akci. Tato kapitola jde hlouběji do formálního API: rozhraní `ComputedFieldDefinition`, jak `defineComputed()` validuje a registruje položky, co se stane s existujícími záznamy a jak `dropComputed()` uklízí.

## Co se naučíte

- Rozhraní `ComputedFieldDefinition`: `depends` a `expr`
- Jak `defineComputed()` validuje, řadí a registruje vypočítané položky
- Že existující záznamy jsou přepočteny okamžitě při definici
- Jak `dropComputed()` odpojí listenery při zachování existujících hodnot
- Introspekce pomocí `getComputed()` a `listComputed()`

## ComputedFieldDefinition

Každá vypočítaná položka je popsána dvěma vlastnostmi:

```typescript
interface ComputedFieldDefinition {
  readonly depends: readonly string[];  // pole, která spouštějí přepočet
  readonly expr: Expression;            // JSON výraz k vyhodnocení
}
```

| Vlastnost | Typ | Účel |
|-----------|-----|------|
| `depends` | `string[]` | Která pole záznamu spouštějí přepočet při změně |
| `expr` | `Expression` | Strom JSON výrazu k vyhodnocení vůči záznamu |

Pole `depends` slouží dvojímu účelu:

1. **Filtr triggerů** — pouze aktualizace polí uvedených v `depends` způsobí přepočet
2. **Dokumentace** — činní explicitním, z čeho každá vypočítaná položka čte

## Registrace vypočítaných položek

Použijte `logic.defineComputed(bucket, fields)`, kde `fields` je mapa názvů položek na definice:

```typescript
await logic.defineComputed('products', {
  sellingPrice: {
    depends: ['costPrice', 'marginPercent'],
    expr: {
      $round: [
        { $multiply: ['$costPrice', { $add: [1, { $divide: ['$marginPercent', 100] }] }] },
        2,
      ],
    },
  },
  profit: {
    depends: ['sellingPrice', 'costPrice'],
    expr: { $subtract: ['$sellingPrice', '$costPrice'] },
  },
});
```

### Co se děje uvnitř defineComputed()

Když zavoláte `defineComputed()`, systém provede několik kroků před návratem:

```text
  defineComputed('products', fields)
        │
        ▼
  1. Kontrola duplicit
     Už definováno pro tento bucket? → Chyba
        │
        ▼
  2. Validace výrazů
     validateExpression() pro každý výraz položky → Chyba při neplatném
        │
        ▼
  3. Topologické řazení
     Seřazení položek tak, že závislosti jsou první → CyclicDependencyError při cyklech
        │
        ▼
  4. Sběr zdrojových polí
     Identifikace nevypočítaných závislostí (triggerovací pole)
        │
        ▼
  5. Přihlášení k událostem
     Naslouchání událostem 'inserted' a 'updated' na bucketu
        │
        ▼
  6. Přepočet existujících záznamů
     Pokud bucket obsahuje data, výpočet hodnot pro každý záznam
```

To znamená, že **po dokončení `defineComputed()` všechny existující záznamy už mají své vypočítané hodnoty**.

### Jedna definice na bucket

Každý bucket může mít nejvýše jednu definici vypočítaných položek. Volání `defineComputed()` podruhé pro stejný bucket vyhodí chybu:

```typescript
await logic.defineComputed('products', {
  total: { depends: ['qty', 'price'], expr: { $multiply: ['$qty', '$price'] } },
});

// Toto vyhodí: "Computed fields already defined for bucket 'products'"
await logic.defineComputed('products', {
  label: { depends: ['name'], expr: { $concat: ['Product: ', '$name'] } },
});
```

Pokud potřebujete změnit definici, nejprve ji zahoďte a pak znovu definujte:

```typescript
await logic.dropComputed('products');
await logic.defineComputed('products', { /* nová definice */ });
```

### Validace výrazů

Každý výraz je zvalidován pomocí `validateExpression()` před registrací. Pokud je jakýkoli výraz neplatný, celé volání `defineComputed()` selže a žádné položky nejsou zaregistrovány:

```typescript
// Toto vyhodí chybu, protože $explode není známý operátor
await logic.defineComputed('items', {
  bad: {
    depends: ['x'],
    expr: { $explode: '$x' } as any,
  },
});
// Error: Invalid expression for computed field "bad": Unknown operator: $explode
```

## Přepočet existujících záznamů

Pokud bucket už obsahuje záznamy v době volání `defineComputed()`, systém je všechny okamžitě přepočte:

```typescript
const items = store.bucket('items');

// Vložení záznamů před definicí vypočítaných položek
await items.insert({ id: '1', qty: 5, price: 10 });
await items.insert({ id: '2', qty: 3, price: 20 });

// Definice vypočítaných položek — existující záznamy jsou přepočteny
await logic.defineComputed('items', {
  total: { depends: ['qty', 'price'], expr: { $multiply: ['$qty', '$price'] } },
});
await logic.settle();

const r1 = await items.get('1');
// r1.total === 50 — vypočteno, přestože záznam existoval před definicí

const r2 = await items.get('2');
// r2.total === 60
```

To je důležité, když přidáváte vypočítané položky do aplikace, která už má data.

## Zahození vypočítaných položek

`logic.dropComputed(bucket)` odstraní definici vypočítaných položek pro bucket:

```typescript
const dropped = await logic.dropComputed('products');
console.log(dropped); // true — definice byla odstraněna

const again = await logic.dropComputed('products');
console.log(again);   // false — nic k zahození
```

Po zahození:

- **Listenery událostí jsou odpojeny** — žádný další automatický přepočet
- **Existující vypočítané hodnoty zůstanou v záznamech** — stanou se běžnými poli
- **Nové vložení/aktualizace nejsou ovlivněny** — žádné vypočítané hodnoty se nepřidávají

```typescript
// Před zahozením: vložení spouští přepočet
await items.insert({ id: '3', qty: 2, price: 15 });
await logic.settle();
// items.get('3') → { id: '3', qty: 2, price: 15, total: 30 }

await logic.dropComputed('items');

// Po zahození: žádný přepočet
await items.insert({ id: '4', qty: 1, price: 10 });
await logic.settle();
// items.get('4') → { id: '4', qty: 1, price: 10 } — žádné pole 'total'
```

## Introspekce

Můžete se dotázat, jaké vypočítané položky jsou definovány:

```typescript
// Získání definice pro konkrétní bucket
const config = logic.getComputed('products');
// { bucket: 'products', fields: { sellingPrice: {...}, profit: {...} } }

// Výpis všech konfigurací vypočítaných položek
const allConfigs = logic.listComputed();
// [{ bucket: 'products', fields: {...} }, { bucket: 'items', fields: {...} }]
```

## Kompletní příklad: Produktový katalog s maržemi

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'catalog' });
  const logic = await Logic.start({ store });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      cost:     { type: 'number', required: true },
      discount: { type: 'number', required: true },
    },
  });

  // Definice vypočítaných položek
  await logic.defineComputed('products', {
    // Cena po slevě: cost * (1 - discount/100)
    salePrice: {
      depends: ['cost', 'discount'],
      expr: {
        $round: [
          { $multiply: ['$cost', { $subtract: [1, { $divide: ['$discount', 100] }] }] },
          2,
        ],
      },
    },
    // Úspora: cost - salePrice
    savings: {
      depends: ['cost', 'salePrice'],
      expr: { $round: [{ $subtract: ['$cost', '$salePrice'] }, 2] },
    },
    // Štítek: "Název produktu (20% off)"
    label: {
      depends: ['name', 'discount'],
      expr: { $concat: ['$name', ' (', '$discount', '% off)'] },
    },
  });

  const products = store.bucket('products');

  // Vložení — všechny tři vypočítané položky jsou spočítány
  await products.insert({ id: 'p1', name: 'Laptop', cost: 1200, discount: 15 });
  await products.insert({ id: 'p2', name: 'Mouse', cost: 50, discount: 10 });
  await logic.settle();

  const p1 = await products.get('p1') as any;
  console.log(`${p1.label}: $${p1.salePrice} (save $${p1.savings})`);
  // Laptop (15% off): $1020 (save $180)

  const p2 = await products.get('p2') as any;
  console.log(`${p2.label}: $${p2.salePrice} (save $${p2.savings})`);
  // Mouse (10% off): $45 (save $5)

  // Aktualizace slevy — přepočítá salePrice, savings a label
  await products.update('p1', { discount: 25 });
  await logic.settle();

  const p1Updated = await products.get('p1') as any;
  console.log(`${p1Updated.label}: $${p1Updated.salePrice} (save $${p1Updated.savings})`);
  // Laptop (25% off): $900 (save $300)

  // Kontrola, co je definováno
  const config = logic.getComputed('products');
  console.log('Computed fields:', Object.keys(config!.fields));
  // Computed fields: ['salePrice', 'savings', 'label']

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Vytvořte definici vypočítaných položek pro bucket `invoices` se zdrojovými poli `subtotal` a `taxRate` (jako procento, např. 21 pro 21 %). Definujte tři vypočítané položky:

1. **`taxAmount`**: `subtotal * taxRate / 100`, zaokrouhleno na 2 desetinná místa
2. **`total`**: `subtotal + taxAmount`
3. **`label`**: spojení `"Invoice total: "` a hodnoty `total`

Zamyslete se, která pole by každá vypočítaná položka měla uvést v `depends`.

<details>
<summary>Řešení</summary>

```typescript
await logic.defineComputed('invoices', {
  taxAmount: {
    depends: ['subtotal', 'taxRate'],
    expr: { $round: [{ $divide: [{ $multiply: ['$subtotal', '$taxRate'] }, 100] }, 2] },
  },
  total: {
    depends: ['subtotal', 'taxAmount'],
    expr: { $add: ['$subtotal', '$taxAmount'] },
  },
  label: {
    depends: ['total'],
    expr: { $concat: ['Invoice total: ', '$total'] },
  },
});
```

**Klíčové body:**

- `taxAmount` závisí na zdrojových polích `subtotal` a `taxRate`
- `total` závisí na zdrojovém poli `subtotal` a vypočítané položce `taxAmount`
- `label` závisí na vypočítané položce `total`
- Systém topologicky seřadí: `taxAmount` → `total` → `label`
- Pro `{ subtotal: 1000, taxRate: 21 }`:
  - `taxAmount` = 210
  - `total` = 1210
  - `label` = "Invoice total: 1210"

</details>

## Shrnutí

- **`ComputedFieldDefinition`** má `depends` (triggerovací pole) a `expr` (JSON výraz)
- `defineComputed(bucket, fields)` validuje výrazy, topologicky řadí položky, přihlašuje se k událostem a přepočítává existující záznamy
- Každý bucket může mít **jednu** definici vypočítaných položek — nejprve zahoďte pro předefinování
- Neplatné výrazy způsobí selhání celého volání `defineComputed()`
- Existující záznamy jsou **okamžitě přepočteny** při definici vypočítaných položek
- `dropComputed(bucket)` odpojí listenery; existující vypočítané hodnoty **zůstanou** v záznamech
- `getComputed(bucket)` a `listComputed()` poskytují introspekci

## Reference API

- [Computed Fields](../../reference/computed-fields.md) — `defineComputed()`, `dropComputed()`, `ComputedFieldDefinition`

---

Další: [Řetězce závislostí](./02-retezce-zavislosti.md)
