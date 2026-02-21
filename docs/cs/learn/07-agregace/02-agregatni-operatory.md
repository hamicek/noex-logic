# Agregátní operátory

Předchozí kapitola představila `groupBy` a stručně použila `$sum` a `$count`. Tato kapitola podrobně pokrývá všech pět agregátních operátorů — jejich syntaxi, chování, okrajové případy a praktické příklady.

## Co se naučíte

- Všech pět agregátních operátorů: `$sum`, `$avg`, `$min`, `$max`, `$count`
- Jak každý operátor zvládá okrajové případy (prázdné skupiny, null hodnoty)
- Jak kombinovat více agregátů v jednom pohledu
- Jak se agregáty aktualizují inkrementálně při vložení, aktualizaci a smazání

## Přehled operátorů

| Operátor | Syntaxe | Vrací | Prázdná skupina |
|----------|---------|-------|-----------------|
| `$sum` | `{ $sum: 'alias.field' }` | Součet všech hodnot | `0` |
| `$avg` | `{ $avg: 'alias.field' }` | Aritmetický průměr | `0` |
| `$min` | `{ $min: 'alias.field' }` | Nejmenší hodnota | `undefined` |
| `$max` | `{ $max: 'alias.field' }` | Největší hodnota | `undefined` |
| `$count` | `{ $count: '*' }` | Počet záznamů | `0` |

Všechny agregátní operátory přijímají referenci na pole ve formátu `alias.field` (bez prefixu `$`), s výjimkou `$count`, který přijímá `'*'` pro počítání všech záznamů.

## $sum

Počítá součet numerického pole přes všechny záznamy ve skupině:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    totalRevenue: { $sum: 'o.total' },
  },
}
```

**Chování:**

- Sčítá numerické hodnoty napříč skupinou
- Vložení zvýší součet, smazání ho sníží
- Aktualizace agregovaného pole přepočítá součet

```
Group "paid": [100, 200, 150] → totalRevenue: 450
Insert 50    → [100, 200, 150, 50] → totalRevenue: 500
Delete 200   → [100, 150, 50] → totalRevenue: 300
Update 100→300 → [300, 150, 50] → totalRevenue: 500
```

## $count

Počítá počet záznamů ve skupině:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    orderCount: { $count: '*' },
  },
}
```

**Syntaxe:**

- `{ $count: '*' }` — počítá všechny záznamy ve skupině

**Chování:**

- Vložení: počet se zvýší o 1
- Smazání: počet se sníží o 1 (skupina se odstraní, pokud počet klesne na 0)

## $avg

Počítá aritmetický průměr numerického pole:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    averageTotal: { $avg: 'o.total' },
  },
}
```

**Chování:**

- `$avg` = součet / počet pro skupinu
- Přepočítá se při každé změně (vložení, smazání, aktualizace)

```
Group "paid": [100, 300] → averageTotal: 200
Insert 200   → [100, 300, 200] → averageTotal: 200
```

## $min / $max

Najdou minimální nebo maximální hodnotu ve skupině:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    cheapest:    { $min: 'o.total' },
    mostExpensive: { $max: 'o.total' },
  },
}
```

**Chování:**

- Vrací nejmenší/největší hodnotu ve skupině
- Když je aktuální min/max záznam **smazán**, systém přepočítá prohledáním zbývajících záznamů
- Když je vložen nový záznam, systém zkontroluje, zda je novým min/max

```
Group "paid": [100, 300, 200]
  → cheapest: 100, mostExpensive: 300

Delete 100 (the min):
  → cheapest: 200, mostExpensive: 300  (přepočítáno)

Delete 300 (the max):
  → cheapest: 200, mostExpensive: 200  (přepočítáno)
```

## Kombinace více agregátů

V jednom `select` můžete použít více agregátních operátorů:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status:   'o.status',
    total:    { $sum: 'o.total' },
    count:    { $count: '*' },
    avg:      { $avg: 'o.total' },
    min:      { $min: 'o.total' },
    max:      { $max: 'o.total' },
  },
}
```

Každý agregát se počítá nezávisle nad stejnou skupinou záznamů.

## Kompletní příklad: Analytika objednávek

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'aggregate-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:     { type: 'string', required: true },
      status: { type: 'string', required: true },
      total:  { type: 'number', required: true },
    },
  });

  const orders = store.bucket('orders');
  await orders.insert({ id: '1', status: 'paid', total: 100 });
  await orders.insert({ id: '2', status: 'paid', total: 300 });
  await orders.insert({ id: '3', status: 'paid', total: 200 });
  await orders.insert({ id: '4', status: 'pending', total: 50 });
  await orders.insert({ id: '5', status: 'pending', total: 75 });

  // Kompletní statistiky podle stavu
  await logic.defineView({
    name: 'orderStats',
    from: { o: 'orders' },
    groupBy: 'o.status',
    select: {
      status: 'o.status',
      count:  { $count: '*' },
      total:  { $sum: 'o.total' },
      avg:    { $avg: 'o.total' },
      min:    { $min: 'o.total' },
      max:    { $max: 'o.total' },
    },
    reactive: true,
  });

  console.log('Order Statistics:');
  for (const row of logic.queryView('orderStats')) {
    const r = row as any;
    console.log(`  ${r.status}:`);
    console.log(`    count: ${r.count}, total: $${r.total}`);
    console.log(`    avg: $${r.avg}, min: $${r.min}, max: $${r.max}`);
  }
  // Order Statistics:
  //   paid:
  //     count: 3, total: $600
  //     avg: $200, min: $100, max: $300
  //   pending:
  //     count: 2, total: $125
  //     avg: $62.5, min: $50, max: $75

  // Smazání objednávky s minimální hodnotou ve skupině paid
  await orders.delete('1');
  await logic.settle();

  console.log('\nAfter deleting order 1 (paid, $100):');
  const paidRow = logic.queryView('orderStats').find((r: any) => r.status === 'paid') as any;
  console.log(`  paid: count=${paidRow.count}, total=$${paidRow.total}, min=$${paidRow.min}, max=$${paidRow.max}`);
  // After deleting order 1 (paid, $100):
  //   paid: count=2, total=$500, min=$200, max=$300

  // Aktualizace agregovaného pole
  await orders.update('2', { total: 500 });
  await logic.settle();

  console.log('\nAfter updating order 2 total to $500:');
  const updated = logic.queryView('orderStats').find((r: any) => r.status === 'paid') as any;
  console.log(`  paid: count=${updated.count}, total=$${updated.total}, avg=$${updated.avg}`);
  // After updating order 2 total to $500:
  //   paid: count=2, total=$700, avg=$350

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Mějme bucket `products` s poli `id`, `category` (string), `price` (number) a `rating` (number). Definujte pohled `categoryInsights`, který seskupuje podle `category` a zobrazuje:

1. `category` — skupinový klíč
2. `productCount` — počet produktů
3. `avgPrice` — průměrná cena
4. `cheapest` — minimální cena
5. `bestRating` — maximální hodnocení

<details>
<summary>Řešení</summary>

```typescript
await logic.defineView({
  name: 'categoryInsights',
  from: { p: 'products' },
  groupBy: 'p.category',
  select: {
    category:     'p.category',
    productCount: { $count: '*' },
    avgPrice:     { $avg: 'p.price' },
    cheapest:     { $min: 'p.price' },
    bestRating:   { $max: 'p.rating' },
  },
});
```

**Klíčové body:**

- Můžete agregovat různá pole v jednom pohledu: `$avg` nad `price`, `$min` nad `price`, `$max` nad `rating`
- `$count: '*'` počítá všechny záznamy bez ohledu na pole
- Každý agregát pracuje nezávisle nad záznamy skupiny

</details>

## Shrnutí

- **`$sum`** sčítá numerické hodnoty přes skupinu (prázdná → 0)
- **`$count`** počítá záznamy ve skupině pomocí `{ $count: '*' }` (prázdná → 0)
- **`$avg`** počítá aritmetický průměr (prázdná → 0)
- **`$min`** / **`$max`** nacházejí extrémy (prázdná → `undefined`)
- Můžete kombinovat **více agregátů** v jednom `select` — každý se počítá nezávisle
- Všechny agregáty se aktualizují **inkrementálně**: vložení, smazání a aktualizace upraví agregát bez úplného přepočítání
- Smazání aktuálního min/max spustí **kompletní prohledání** skupiny pro nalezení nového extrému

## API Reference

- [Operators](../../reference/operators.md) — `$sum`, `$avg`, `$min`, `$max`, `$count`
- [Derived Views](../../reference/derived-views.md) — `groupBy` a agregátní výrazy v `select`

---

Další: [Složité agregace](./03-slozite-agregace.md)
