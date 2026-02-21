# Filtrování a výběr

Viděli jste jednoduché podmínky `where` jako `{ 'o.status': 'shipped' }`. Ale systém filtrů pohledů nabízí mnohem více: porovnávací operátory, kontroly rozsahů, porovnávání řetězců, logické kombinátory a další. Tato kapitola pokrývá celou syntaxi `where`, pokročilé vzory `select`, `orderBy` a `limit`.

## Co se naučíte

- Všechny operátory filtrů `where`: rovnost, porovnání, členství, řetězcové a logické
- Jak kombinovat podmínky s `$and` a `$or`
- Pokročilé vzory `select` s podmíněnými výrazy
- Jak `orderBy` řadí výsledky (jednoduché a vícenásobné řazení)
- Jak `limit` omezuje počet výsledků

## Filtry where

Položka `where` je objekt, kde klíče jsou názvy `alias.field` a hodnoty popisují podmínku. Nejjednodušší formou je přímá rovnost:

```typescript
where: { 'o.status': 'shipped' }   // o.status === 'shipped'
where: { 'o.active': true }        // o.active === true
where: { 'o.count': 0 }            // o.count === 0
```

Pro cokoli nad rámec rovnosti použijte objekty operátorů.

## Operátory filtrů

### Porovnávací operátory

| Operátor | Význam | Příklad |
|----------|--------|---------|
| `$eq` | Rovno | `{ $eq: 'shipped' }` |
| `$neq` | Nerovno | `{ $neq: 'cancelled' }` |
| `$gt` | Větší než | `{ $gt: 100 }` |
| `$gte` | Větší nebo rovno | `{ $gte: 100 }` |
| `$lt` | Menší než | `{ $lt: 50 }` |
| `$lte` | Menší nebo rovno | `{ $lte: 50 }` |

```typescript
// Objednávky nad $100
where: { 'o.total': { $gt: 100 } }

// Objednávky mezi $50 a $500 (včetně)
where: {
  'o.total': { $gte: 50, $lte: 500 },
}
```

Více operátorů na stejné položce je kombinováno s AND — `{ $gte: 50, $lte: 500 }` znamená, že hodnota musí splnit obě podmínky.

### Operátor rozsahu

| Operátor | Význam | Příklad |
|----------|--------|---------|
| `$between` | Hodnota v rozsahu [min, max] | `{ $between: [50, 500] }` |

```typescript
// Ekvivalent { $gte: 50, $lte: 500 }
where: { 'o.total': { $between: [50, 500] } }
```

### Operátory členství

| Operátor | Význam | Příklad |
|----------|--------|---------|
| `$in` | Hodnota je v seznamu | `{ $in: ['shipped', 'delivered'] }` |
| `$nin` | Hodnota NENÍ v seznamu | `{ $nin: ['cancelled', 'returned'] }` |

```typescript
// Objednávky, které jsou buď odeslané nebo doručené
where: { 'o.status': { $in: ['shipped', 'delivered'] } }

// Objednávky, které NEJSOU zrušené nebo vrácené
where: { 'o.status': { $nin: ['cancelled', 'returned'] } }
```

### Operátor existence

| Operátor | Význam | Příklad |
|----------|--------|---------|
| `$exists` | Položka existuje (není null/undefined) | `{ $exists: true }` |

```typescript
// Objednávky, které mají číslo zásilky
where: { 'o.trackingNumber': { $exists: true } }

// Objednávky bez čísla zásilky
where: { 'o.trackingNumber': { $exists: false } }
```

### Řetězcové operátory

| Operátor | Význam | Case-sensitive? |
|----------|--------|-----------------|
| `$contains` | Řetězec obsahuje podřetězec | Ne (case-insensitive) |
| `$startsWith` | Řetězec začíná prefixem | Ano |
| `$endsWith` | Řetězec končí suffixem | Ano |

```typescript
// Produkty obsahující "widget" (case-insensitive)
where: { 'p.name': { $contains: 'widget' } }
// Odpovídá: "Blue Widget", "WIDGET Pro", "mini-widget"

// Produkty začínající na "Pro"
where: { 'p.name': { $startsWith: 'Pro' } }
// Odpovídá: "Pro Widget", "Professional" — NE "pro widget" (case-sensitive)

// Soubory končící na ".pdf"
where: { 'f.name': { $endsWith: '.pdf' } }
```

## Kombinování podmínek

### Více položek (implicitní AND)

Když ve `where` zadáte více klíčů, jsou kombinovány s AND:

```typescript
// status je 'shipped' AND total > 100
where: {
  'o.status': 'shipped',
  'o.total': { $gt: 100 },
}
```

### $or — shoda s jakoukoli podmínkou

Použijte `$or` pro shodu záznamů, které splňují **jakoukoli** z uvedených podmínek:

```typescript
// status je 'shipped' OR total > 500
where: {
  $or: [
    { 'o.status': 'shipped' },
    { 'o.total': { $gt: 500 } },
  ],
}
```

### $and — shoda se všemi podmínkami (explicitní)

Použijte `$and` pro explicitní seskupení AND, zejména v kombinaci s `$or`:

```typescript
// (status je 'shipped' OR status je 'delivered') AND total > 100
where: {
  $and: [
    { $or: [
      { 'o.status': 'shipped' },
      { 'o.status': 'delivered' },
    ]},
    { 'o.total': { $gt: 100 } },
  ],
}
```

### Složitý příklad

```typescript
// Prémiová elektronika: kategorie je 'electronics', cena > 500
// a buď skladem nebo na předobjednávku
where: {
  'p.category': 'electronics',
  'p.price': { $gt: 500 },
  $or: [
    { 'p.inStock': true },
    { 'p.status': 'pre-order' },
  ],
}
```

## Pokročilé vzory select

### Podmíněné položky s $cond

Použijte `$cond` v `select` pro vytváření různých hodnot na základě podmínek:

```typescript
select: {
  name: 'o.name',
  total: 'o.total',
  tier: {
    $cond: [
      { $gte: ['$o.total', 1000] },
      'premium',
      { $cond: [
        { $gte: ['$o.total', 100] },
        'standard',
        'basic',
      ]},
    ],
  },
}
// total >= 1000 → tier: 'premium'
// total >= 100  → tier: 'standard'
// total < 100   → tier: 'basic'
```

### Formátování řetězců

Sestavte čitelné popisky ze zdrojových dat:

```typescript
select: {
  label: { $concat: ['$p.name', ' ($', '$p.price', ')'] },
  // "Laptop ($1200)"
}
```

### Aritmetika v select

Vypočítejte odvozené hodnoty přímo v pohledu:

```typescript
select: {
  name: 'p.name',
  price: 'p.price',
  priceWithVat: { $round: [{ $multiply: ['$p.price', 1.21] }, 2] },
  vatAmount: { $round: [{ $multiply: ['$p.price', 0.21] }, 2] },
}
```

## OrderBy

Položka `orderBy` určuje, jak se výsledky řadí. Jedná se o pole specifikací řazení:

```typescript
orderBy: [
  { field: 'total', direction: 'desc' },
]
```

| Vlastnost | Typ | Výchozí | Popis |
|-----------|-----|---------|-------|
| `field` | `string` | (povinné) | Název výstupní položky z `select` |
| `direction` | `'asc' \| 'desc'` | `'asc'` | Směr řazení |

### Vícenásobné řazení

Řazení podle více položek — každá následující položka rozhoduje remízy z předchozí:

```typescript
orderBy: [
  { field: 'category' },                       // primární: kategorie vzestupně
  { field: 'price', direction: 'desc' },        // sekundární: cena sestupně
]
```

### Chování řazení

| Typ hodnoty | Pořadí řazení |
|------------|---------------|
| `null` / `undefined` | Řadí se první (před ostatní hodnoty) |
| Čísla | Numerické porovnání |
| Řetězce | Porovnání s ohledem na locale (`localeCompare`) |
| Smíšené typy | Převedeny na řetězce pro porovnání |

## Limit

Položka `limit` omezuje počet výsledků **po** filtrování a řazení:

```typescript
// Top 5 nejdražších produktů
{
  name: 'topProducts',
  from: { p: 'products' },
  select: { name: 'p.name', price: 'p.price' },
  orderBy: [{ field: 'price', direction: 'desc' }],
  limit: 5,
}
```

Bez `orderBy` vrátí `limit` libovolnou podmnožinu — vždy kombinujte `limit` s `orderBy` pro smysluplné výsledky.

## Kompletní příklad: Dashboard pro vyhledávání produktů

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'filter-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      category: { type: 'string', required: true },
      price:    { type: 'number', required: true },
      rating:   { type: 'number', required: true },
      inStock:  { type: 'boolean', required: true },
    },
  });

  const products = store.bucket('products');
  await products.insert({ id: 'p1', name: 'Laptop Pro',      category: 'electronics', price: 1200, rating: 4.5, inStock: true });
  await products.insert({ id: 'p2', name: 'Wireless Mouse',  category: 'electronics', price: 35,   rating: 4.2, inStock: true });
  await products.insert({ id: 'p3', name: 'Standing Desk',   category: 'furniture',   price: 450,  rating: 4.8, inStock: false });
  await products.insert({ id: 'p4', name: 'Monitor 27"',     category: 'electronics', price: 600,  rating: 4.6, inStock: true });
  await products.insert({ id: 'p5', name: 'Office Chair',    category: 'furniture',   price: 300,  rating: 4.1, inStock: true });
  await products.insert({ id: 'p6', name: 'USB Hub',         category: 'electronics', price: 25,   rating: 3.9, inStock: true });
  await products.insert({ id: 'p7', name: 'Desk Lamp',       category: 'furniture',   price: 80,   rating: 4.3, inStock: true });

  // Pohled 1: Prémiová elektronika (skladem, cena > $100, hodnocení >= 4.5)
  await logic.defineView({
    name: 'premiumElectronics',
    from: { p: 'products' },
    where: {
      'p.category': 'electronics',
      'p.price': { $gt: 100 },
      'p.rating': { $gte: 4.5 },
      'p.inStock': true,
    },
    select: {
      name: 'p.name',
      price: 'p.price',
      rating: 'p.rating',
      priceWithVat: { $round: [{ $multiply: ['$p.price', 1.21] }, 2] },
    },
    orderBy: [{ field: 'rating', direction: 'desc' }],
  });

  // Pohled 2: Cenově výhodné kousky (cena < $100, skladem), top 3 podle hodnocení
  await logic.defineView({
    name: 'budgetPicks',
    from: { p: 'products' },
    where: {
      'p.price': { $lt: 100 },
      'p.inStock': true,
    },
    select: {
      name: 'p.name',
      price: 'p.price',
      rating: 'p.rating',
      value: {
        $cond: [
          { $gte: ['$p.rating', 4.0] },
          'great value',
          'good value',
        ],
      },
    },
    orderBy: [{ field: 'rating', direction: 'desc' }],
    limit: 3,
  });

  // Pohled 3: Všechny produkty s popiskem dostupnosti
  await logic.defineView({
    name: 'productList',
    from: { p: 'products' },
    select: {
      name: 'p.name',
      category: 'p.category',
      price: 'p.price',
      availability: {
        $cond: ['$p.inStock', 'In Stock', 'Out of Stock'],
      },
    },
    orderBy: [
      { field: 'category' },
      { field: 'price', direction: 'desc' },
    ],
  });

  console.log('Premium Electronics:');
  for (const p of logic.queryView('premiumElectronics')) {
    const item = p as any;
    console.log(`  ${item.name}: $${item.price} (incl. VAT: $${item.priceWithVat}), rating ${item.rating}`);
  }
  // Premium Electronics:
  //   Monitor 27": $600 (incl. VAT: $726), rating 4.6
  //   Laptop Pro: $1200 (incl. VAT: $1452), rating 4.5

  console.log('\nBudget Picks (top 3):');
  for (const p of logic.queryView('budgetPicks')) {
    const item = p as any;
    console.log(`  ${item.name}: $${item.price} — ${item.value}`);
  }
  // Budget Picks (top 3):
  //   Desk Lamp: $80 — great value
  //   Wireless Mouse: $35 — great value
  //   USB Hub: $25 — good value

  console.log('\nFull Product List:');
  for (const p of logic.queryView('productList')) {
    const item = p as any;
    console.log(`  [${item.category}] ${item.name}: $${item.price} — ${item.availability}`);
  }
  // Full Product List:
  //   [electronics] Laptop Pro: $1200 — In Stock
  //   [electronics] Monitor 27": $600 — In Stock
  //   [electronics] Wireless Mouse: $35 — In Stock
  //   [electronics] USB Hub: $25 — In Stock
  //   [furniture] Standing Desk: $450 — Out of Stock
  //   [furniture] Office Chair: $300 — In Stock
  //   [furniture] Desk Lamp: $80 — In Stock

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Mějme bucket `employees` s položkami `id`, `name`, `department`, `salary` a `yearsOfService`. Vytvořte pohled s názvem `seniorHighEarners`, který:

1. Filtruje zaměstnance s `salary` >= 80000 AND `yearsOfService` >= 5
2. Vystupuje `name`, `department`, `salary` a vypočítanou položku `bonus` (10 % z platu pokud yearsOfService >= 10, jinak 5 % z platu)
3. Řadí podle `bonus` sestupně
4. Omezuje na top 10

<details>
<summary>Řešení</summary>

```typescript
await logic.defineView({
  name: 'seniorHighEarners',
  from: { e: 'employees' },
  where: {
    'e.salary': { $gte: 80000 },
    'e.yearsOfService': { $gte: 5 },
  },
  select: {
    name: 'e.name',
    department: 'e.department',
    salary: 'e.salary',
    bonus: {
      $round: [
        { $multiply: [
          '$e.salary',
          { $cond: [
            { $gte: ['$e.yearsOfService', 10] },
            0.10,
            0.05,
          ]},
        ]},
        2,
      ],
    },
  },
  orderBy: [{ field: 'bonus', direction: 'desc' }],
  limit: 10,
});
```

**Klíčové body:**

- `where` kombinuje dvě podmínky s implicitním AND
- `bonus` používá `$cond` pro výběr mezi 10 % a 5 % na základě `yearsOfService`
- `$round` zajišťuje čistý desetinný výstup
- `orderBy` + `limit` dohromady dávají "top 10 podle bonusu"

</details>

## Shrnutí

- **Rovnost** je výchozí chování `where`: `{ 'o.status': 'shipped' }`
- **Operátory** umožňují bohaté filtrování: `$eq`, `$neq`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`, `$between`, `$contains`, `$startsWith`, `$endsWith`
- Více operátorů na stejné položce se kombinuje s **AND**: `{ $gte: 50, $lte: 500 }`
- Více podmínek na různých položkách se kombinuje s **implicitním AND**
- **`$or`** a **`$and`** poskytují explicitní logické seskupení
- **`$contains`** je case-insensitive; `$startsWith` a `$endsWith` jsou case-sensitive
- Použijte **výrazy** v `select` pro vypočítané výstupní položky (`$cond`, `$multiply`, `$concat` atd.)
- **`orderBy`** řadí podle názvů výstupních položek s volitelným `direction` (`'asc'` nebo `'desc'`)
- **`limit`** omezuje výsledky po řazení — vždy kombinujte s `orderBy`

## API Reference

- [Odvozené pohledy](../../reference/derived-views.md) — `DerivedViewDefinition`, `where`, `orderBy`, `limit`
- [View Compiler](../../reference/view-compiler.md) — Operátory filtrů

---

Další: [Základy spojení](../06-spojeni/01-zaklady-spojeni.md)
