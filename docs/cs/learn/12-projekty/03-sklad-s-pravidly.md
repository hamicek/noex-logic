# Projekt: Sklad s pravidly

Vybudujte systém řízení skladových zásob, který sleduje pohyby zboží, vypočítává aktuální stavy zásob, vynucuje omezení nezáporných zásob a integruje se s noex-rules pro automatické upozornění na doplnění, když zásoby klesnou pod prahovou hodnotu.

## Co budete budovat

- **Buckety:** `products`, `warehouses`, `stock_movements`
- **Vypočítané položky:** `movementValue` (qty * unitCost)
- **Pohledy:** `currentStock`, `lowStockProducts`, `warehouseSummary`
- **Integritní omezení:** `nonNegativeQty`, `validMovementType`
- **Integrace s noex-rules:** automatická událost při nízkých zásobách

## Datový model

```text
  warehouses              products               stock_movements
  ┌──────────────┐        ┌──────────────┐        ┌──────────────────┐
  │ id           │        │ id           │        │ id               │
  │ name         │        │ name         │        │ productId        │
  │ location     │        │ sku          │        │ warehouseId      │
  └──────────────┘        │ unitCost     │        │ type (in/out)    │
                          │ reorderPoint │        │ qty              │
                          └──────────────┘        │ unitCost         │
                                                  │ ── computed ──   │
                                                  │ movementValue    │
                                                  └──────────────────┘
```

## Krok 1: Nastavení

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'inventory' });
  const logic = await Logic.start({ store });

  await store.defineBucket('warehouses', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      location: { type: 'string', required: true },
    },
  });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:           { type: 'string', required: true },
      name:         { type: 'string', required: true },
      sku:          { type: 'string', required: true },
      unitCost:     { type: 'number', required: true },
      reorderPoint: { type: 'number', required: true },
    },
  });

  await store.defineBucket('stock_movements', {
    key: 'id',
    schema: {
      id:          { type: 'string', required: true },
      productId:   { type: 'string', required: true },
      warehouseId: { type: 'string', required: true },
      type:        { type: 'string', required: true },
      qty:         { type: 'number', required: true },
      unitCost:    { type: 'number', required: true },
    },
  });
```

## Krok 2: Vypočítané položky

```typescript
  // Hodnota pohybu = qty * unitCost
  await logic.defineComputed('stock_movements', {
    movementValue: {
      depends: ['qty', 'unitCost'],
      expr: { $multiply: ['$qty', '$unitCost'] },
    },
  });
```

## Krok 3: Integritní omezení

```typescript
  // Množství musí být kladné
  await logic.defineConstraint({
    name: 'nonNegativeQty',
    on: 'stock_movements',
    expr: { $gt: ['$qty', 0] },
    message: 'Movement quantity must be positive',
  });

  // Typ pohybu musí být 'in' nebo 'out'
  await logic.defineConstraint({
    name: 'validMovementType',
    on: 'stock_movements',
    expr: { $in: ['$type', ['in', 'out']] },
    message: 'Movement type must be "in" or "out"',
  });
```

## Krok 4: Odvozené pohledy

### Aktuální zásoby na produkt

Agregace skladových pohybů pro výpočet aktuální úrovně zásob. Příchozí pohyby přidávají, odchozí odečítají. Modelujeme to pomocí `$sum` na `qty`, kde pohyby typu `in` mají kladné qty a pohyby typu `out` mají záporné qty ve vypočítané položce:

```typescript
  // Nejprve přidáme vypočítanou položku pro podepsané množství
  // Předefinujeme vypočítané položky (drop + define) pro přidání signedQty
  await logic.dropComputed('stock_movements');
  await logic.defineComputed('stock_movements', {
    movementValue: {
      depends: ['qty', 'unitCost'],
      expr: { $multiply: ['$qty', '$unitCost'] },
    },
    signedQty: {
      depends: ['qty', 'type'],
      expr: {
        $cond: [
          { $eq: ['$type', 'in'] },
          '$qty',
          { $multiply: ['$qty', -1] },
        ],
      },
    },
  });
  await logic.settle();

  // Aktuální zásoby na produkt (přes všechny sklady)
  await logic.defineView({
    name: 'currentStock',
    from: { m: 'stock_movements' },
    groupBy: 'm.productId',
    select: {
      productId:    'm.productId',
      currentStock: { $sum: 'm.signedQty' },
      totalValue:   { $sum: 'm.movementValue' },
    },
    reactive: true,
  });
```

### Souhrn skladu

Zásoby podle skladu:

```typescript
  await logic.defineView({
    name: 'warehouseSummary',
    from: { m: 'stock_movements' },
    groupBy: ['m.warehouseId', 'm.productId'],
    select: {
      warehouseId: 'm.warehouseId',
      productId:   'm.productId',
      stock:       { $sum: 'm.signedQty' },
    },
    reactive: true,
  });
```

### Produkty s nízkými zásobami

Spojení pohledu aktuálních zásob s produkty pro nalezení položek pod bodem doplnění:

```typescript
  await logic.defineView({
    name: 'lowStockProducts',
    from: { s: '@currentStock', p: 'products' },
    join: { 's.productId': 'p.id' },
    where: { 's.currentStock': { $lte: 10 } },
    select: {
      productId:    'p.id',
      name:         'p.name',
      sku:          'p.sku',
      currentStock: 's.currentStock',
      reorderPoint: 'p.reorderPoint',
    },
    reactive: true,
  });
```

Poznámka: `lowStockProducts` používá `@currentStock` (referenci pohled-na-pohled), takže používá strategii materializace `full`.

## Krok 5: Naplnění dat a testování

```typescript
  const warehouses = store.bucket('warehouses');
  const products = store.bucket('products');
  const movements = store.bucket('stock_movements');

  // Sklady
  await warehouses.insert({ id: 'w1', name: 'Hlavní sklad', location: 'Praha' });
  await warehouses.insert({ id: 'w2', name: 'Vedlejší sklad', location: 'Brno' });

  // Produkty
  await products.insert({ id: 'p1', name: 'Widget', sku: 'WDG-001', unitCost: 10, reorderPoint: 20 });
  await products.insert({ id: 'p2', name: 'Gadget', sku: 'GDG-001', unitCost: 25, reorderPoint: 15 });

  // Skladové pohyby — počáteční zásoby
  const validateAndInsert = async (record: Record<string, unknown>) => {
    logic.validateRecord('stock_movements', record, 'insert');
    await movements.insert(record);
  };

  await validateAndInsert({ id: 'm1', productId: 'p1', warehouseId: 'w1', type: 'in', qty: 100, unitCost: 10 });
  await validateAndInsert({ id: 'm2', productId: 'p1', warehouseId: 'w2', type: 'in', qty: 50, unitCost: 10 });
  await validateAndInsert({ id: 'm3', productId: 'p2', warehouseId: 'w1', type: 'in', qty: 30, unitCost: 25 });
  await logic.settle();

  console.log('Aktuální zásoby:', logic.queryView('currentStock'));
  // → [
  //     { productId: 'p1', currentStock: 150, totalValue: 1500 },
  //     { productId: 'p2', currentStock: 30, totalValue: 750 }
  //   ]

  console.log('Nízké zásoby:', logic.queryView('lowStockProducts'));
  // → [] (žádné produkty pod prahem zatím)
```

## Krok 6: Vyčerpání zásob a upozornění

```typescript
  // Prodej většiny gadgetů
  await validateAndInsert({ id: 'm4', productId: 'p2', warehouseId: 'w1', type: 'out', qty: 25, unitCost: 25 });
  await logic.settle();

  console.log('\nPo prodeji 25 gadgetů:');
  console.log('Aktuální zásoby:', logic.queryView('currentStock'));
  // → p2 currentStock: 5

  console.log('Nízké zásoby:', logic.queryView('lowStockProducts'));
  // → [{ productId: 'p2', name: 'Gadget', sku: 'GDG-001', currentStock: 5, reorderPoint: 15 }]
```

## Krok 7: Integrace s noex-rules

noex-rules může sledovat stavy nízkých zásob a spouštět automatické akce. Zde je koncepční integrace:

```typescript
  // Odběr změn nízkých zásob
  logic.subscribeView('lowStockProducts', (lowStockItems) => {
    for (const item of lowStockItems) {
      if ((item.currentStock as number) <= (item.reorderPoint as number)) {
        console.log(
          `[UPOZORNĚNÍ NA DOPLNĚNÍ] ${item.name} (${item.sku}): ` +
          `zásoby=${item.currentStock}, bod doplnění=${item.reorderPoint}`
        );

        // V reálné aplikaci byste emitovali fakt do noex-rules:
        // await rules.assertFact(`product:${item.productId}:lowStock`, {
        //   productId: item.productId,
        //   currentStock: item.currentStock,
        //   reorderPoint: item.reorderPoint,
        // });
        //
        // Pravidlo by pak spustilo akci:
        // rules.defineRule({
        //   name: 'auto-reorder',
        //   when: { pattern: 'product:*:lowStock' },
        //   then: async (fact) => {
        //     // Vytvoření nákupní objednávky, odeslání emailu atd.
        //   },
        // });
      }
    }
  });

  // Prodej dalších gadgetů — spustí upozornění
  await validateAndInsert({ id: 'm5', productId: 'p2', warehouseId: 'w1', type: 'out', qty: 3, unitCost: 25 });
  await logic.settle();
  // → [UPOZORNĚNÍ NA DOPLNĚNÍ] Gadget (GDG-001): zásoby=2, bod doplnění=15

  // Validace integritního omezení
  try {
    logic.validateRecord('stock_movements', {
      id: 'm-bad', productId: 'p1', warehouseId: 'w1', type: 'transfer', qty: 10, unitCost: 10,
    }, 'insert');
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      console.log(`\nZamítnuto: ${err.message}`);
      // → Zamítnuto: Movement type must be "in" or "out"
    }
  }

  await logic.destroy();
  await store.stop();
}

main();
```

## Souhrn architektury

```text
  stock_movements
      │
      ├─► computed: movementValue, signedQty
      │
      ├─► view: currentStock (groupBy productId, $sum signedQty)
      │     │
      │     └─► view: lowStockProducts (join @currentStock + products)
      │           │
      │           └─► odběratel: upozornění na doplnění → noex-rules
      │
      └─► view: warehouseSummary (groupBy warehouseId + productId)

  Integritní omezení:
    stock_movements ──► nonNegativeQty (scope záznamu)
    stock_movements ──► validMovementType (scope záznamu)
```

## Strategie pohledů

| Pohled | Zdroje | GroupBy | Reference na pohled | Strategie |
|--------|--------|---------|---------------------|-----------|
| `currentStock` | 1 | Ano | Ne | incremental-aggregate |
| `warehouseSummary` | 1 | Ano | Ne | incremental-aggregate |
| `lowStockProducts` | 2 | Ne | Ano (`@currentStock`) | full |

## Cvičení

Rozšiřte skladový systém o:

1. Pohled `movementHistory`, který spojí `stock_movements` s `products` a `warehouses` a zobrazí `productName`, `warehouseName`, `type`, `qty` a `movementValue`
2. Integritní omezení `maxSingleMovement`, které omezí jednotlivý pohyb na maximálně 1000 jednotek

<details>
<summary>Řešení</summary>

```typescript
// 1. Historie pohybů — trojitý join
await logic.defineView({
  name: 'movementHistory',
  from: {
    m: 'stock_movements',
    p: 'products',
    w: 'warehouses',
  },
  join: {
    'm.productId': 'p.id',
    'm.warehouseId': 'w.id',
  },
  select: {
    id:            'm.id',
    productName:   'p.name',
    warehouseName: 'w.name',
    type:          'm.type',
    qty:           'm.qty',
    movementValue: 'm.movementValue',
  },
  orderBy: [{ field: 'id', direction: 'desc' }],
  reactive: true,
});

// 2. Maximální množství jednoho pohybu
await logic.defineConstraint({
  name: 'maxSingleMovement',
  on: 'stock_movements',
  expr: { $lte: ['$qty', 1000] },
  message: 'Single movement cannot exceed 1000 units',
});
```

**Klíčové body:**

- Trojitý join používá dva záznamy v objektu `join`
- Strategie pro `movementHistory`: `incremental-join` (více zdrojů, bez groupBy, bez referencí na pohled)
- Omezení používá `$lte` pro zastropování na 1000 jednotek
- Všechna omezení na úrovni záznamu (`nonNegativeQty`, `validMovementType`, `maxSingleMovement`) se kontrolují v jednom volání `validateRecord()`

</details>

## Shrnutí

- **Vypočítané položky** odvozují hodnoty na úrovni záznamu (hodnota pohybu, podepsané množství)
- **Agregační pohledy** vypočítávají průběžné součty seskupením pohybů (`currentStock`, `warehouseSummary`)
- **Reference pohled-na-pohled** umožňují vrstvené pohledy (`lowStockProducts` čte z `@currentStock`)
- **Integritní omezení** zajišťují integritu dat na úrovni záznamu (platné typy, kladná množství)
- **Reaktivní odběry** propojují noex-logic s noex-rules — přihlaste se k odběru pohledu, emitujte fakta při splnění podmínek
- Vzor **signedQty** (kladné pro `in`, záporné pro `out`) umožňuje `$sum` vypočítat čisté zásoby

---

Zpět na [přehled kurzů](../index.md)
