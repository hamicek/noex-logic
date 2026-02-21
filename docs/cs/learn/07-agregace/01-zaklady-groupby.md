# Základy GroupBy

Pohledy dosud produkovaly jeden výstupní řádek na jeden zdrojový záznam. Co ale když potřebujete souhrny — celkový prodej podle regionu, průměrnou hodnotu objednávky podle stavu nebo počet uživatelů podle oddělení? K tomu slouží `groupBy`. Rozdělí záznamy do skupin a umožní vám počítat agregované hodnoty nad každou skupinou.

## Co se naučíte

- Jak `groupBy` rozděluje záznamy do skupin
- Jak skupinové klíče určují, které záznamy patří k sobě
- Seskupování podle jednoho pole a podle více polí
- Jak `select` funguje se seskupenými pohledy
- Inkrementální agregační pipeline

## Koncept

Bez seskupování produkuje každý zdrojový záznam jeden výstupní řádek. S `groupBy` se všechny záznamy se stejným skupinovým klíčem spojí do **jednoho** výstupního řádku:

```text
Zdrojové záznamy:                      Seskupený výstup:
┌────┬─────────┬───────┐               ┌─────────┬───────┐
│ id │ status  │ total │               │ status  │ total │
├────┼─────────┼───────┤               ├─────────┼───────┤
│ 1  │ paid    │  100  │  ─┐           │ paid    │  450  │ (sum of 100+200+150)
│ 2  │ paid    │  200  │   ├─ group ─► │         │       │
│ 4  │ paid    │  150  │  ─┘           │         │       │
│ 3  │ pending │   50  │  ── group ──► │ pending │   50  │ (sum of 50)
└────┴─────────┴───────┘               └─────────┴───────┘
```

## Seskupování podle jednoho pole

Nejjednodušší forma seskupuje podle jednoho pole:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    total: { $sum: 'o.total' },
  },
}
```

- **`groupBy: 'o.status'`** — rozdělí záznamy podle hodnoty `status`
- **`status: 'o.status'`** — vypíše skupinový klíč (převzatý z reprezentativního záznamu)
- **`total: { $sum: 'o.total' }`** — sečte pole `total` přes všechny záznamy ve skupině

### Skupinové klíče

Skupinový klíč je hodnota pole uvedeného v `groupBy`. Záznamy se stejným skupinovým klíčem patří do stejné skupiny:

| Záznam | status (skupinový klíč) | total |
|--------|------------------------|-------|
| Order 1 | `paid` | 100 |
| Order 2 | `paid` | 200 |
| Order 3 | `pending` | 50 |
| Order 4 | `paid` | 150 |

Skupiny: `paid` → [Order 1, 2, 4], `pending` → [Order 3]

Výstup: jeden řádek na každý unikátní skupinový klíč.

## Seskupování podle více polí

Pro seskupení podle kombinace polí předáte pole:

```typescript
{
  from: { o: 'orders' },
  groupBy: ['o.status', 'o.region'],
  select: {
    status: 'o.status',
    region: 'o.region',
    total:  { $sum: 'o.total' },
  },
}
```

Při seskupování podle více polí je skupinový klíč **kombinací** všech uvedených polí. Záznamy musí odpovídat ve **všech** polích, aby patřily do stejné skupiny:

| Záznam | status | region | total |
|--------|--------|--------|-------|
| Order 1 | paid | EU | 100 |
| Order 2 | paid | US | 200 |
| Order 3 | paid | EU | 50 |
| Order 4 | pending | EU | 75 |

Skupiny:
- `(paid, EU)` → [Order 1, 3]
- `(paid, US)` → [Order 2]
- `(pending, EU)` → [Order 4]

Výstup: jeden řádek na každou unikátní kombinaci (status, region).

## Select ve seskupených pohledech

Ve seskupeném pohledu jsou pole v `select` buď:

1. **Pole skupinového klíče** — prosté reference na pole z `groupBy` (převzaté z reprezentativního záznamu)
2. **Agregátní výrazy** — operátory jako `$sum`, `$count`, které počítají přes všechny záznamy ve skupině

```typescript
select: {
  // Pole skupinového klíče (prosté reference)
  status: 'o.status',          // ✓ — status je v groupBy
  region: 'o.region',          // ✓ — region je v groupBy

  // Agregátní výrazy
  total:    { $sum: 'o.total' },    // ✓ — součet přes skupinu
  count:    { $count: '*' },        // ✓ — počet záznamů ve skupině
  avgTotal: { $avg: 'o.total' },    // ✓ — průměr přes skupinu
}
```

## Agregační pipeline

Seskupování zapadá do pipeline pohledu za filtrování a před řazení:

```text
  Zdrojová data (z bucketů)
        │
        ▼
  ┌─────────────┐
  │    Join      │  (pokud více zdrojů)
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Filter     │  where podmínky aplikovány PŘED seskupením
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   GroupBy    │  Rozdělení do skupin podle klíče
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Select     │  Výpočet agregací pro každou skupinu
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   OrderBy    │  Seřazení seskupených výsledků
  └─────────────┘
        │
        ▼
  ┌─────────────┐
  │   Limit      │  Omezení počtu skupin ve výstupu
  └─────────────┘
```

Klíčový bod: **`where` filtry se aplikují PŘED seskupením**. Do skupin se dostanou jen záznamy, které projdou filtrem.

## Inkrementální agregace

Pro pohledy z jednoho zdroje s `groupBy` systém používá strategii **`incremental-aggregate`**. Místo přepočítávání všeho od začátku udržuje stav agregací a aktualizuje ho inkrementálně:

| Změna | Chování |
|-------|---------|
| Vložení | Přidá záznam do skupiny, přepočítá agregaci |
| Smazání | Odebere záznam ze skupiny, přepočítá (nebo odstraní skupinu, pokud je prázdná) |
| Aktualizace (pole mimo groupBy) | Přepočítá agregaci pro skupinu |
| Aktualizace (pole v groupBy) | Přesune záznam ze staré skupiny do nové |

Díky tomu jsou reaktivní agregační pohledy efektivní i při častých změnách.

## Kompletní příklad: Statistiky objednávek

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'groupby-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:     { type: 'string', required: true },
      status: { type: 'string', required: true },
      total:  { type: 'number', required: true },
      region: { type: 'string', required: true },
    },
  });

  const orders = store.bucket('orders');
  await orders.insert({ id: '1', status: 'paid', total: 100, region: 'EU' });
  await orders.insert({ id: '2', status: 'paid', total: 200, region: 'US' });
  await orders.insert({ id: '3', status: 'pending', total: 50, region: 'EU' });
  await orders.insert({ id: '4', status: 'paid', total: 150, region: 'EU' });

  // Seskupení podle jednoho pole: celkové hodnoty podle stavu
  await logic.defineView({
    name: 'statusTotals',
    from: { o: 'orders' },
    groupBy: 'o.status',
    select: {
      status: 'o.status',
      total:  { $sum: 'o.total' },
      count:  { $count: '*' },
    },
    reactive: true,
  });

  console.log('Totals by Status:');
  for (const row of logic.queryView('statusTotals')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count} orders)`);
  }
  // Totals by Status:
  //   paid: $450 (3 orders)
  //   pending: $50 (1 orders)

  // Seskupení podle více polí: celkové hodnoty podle stavu A regionu
  await logic.defineView({
    name: 'regionalTotals',
    from: { o: 'orders' },
    groupBy: ['o.status', 'o.region'],
    select: {
      status: 'o.status',
      region: 'o.region',
      total:  { $sum: 'o.total' },
    },
    reactive: true,
  });

  console.log('\nTotals by Status + Region:');
  for (const row of logic.queryView('regionalTotals')) {
    const r = row as any;
    console.log(`  ${r.status}/${r.region}: $${r.total}`);
  }
  // Totals by Status + Region:
  //   paid/EU: $250
  //   paid/US: $200
  //   pending/EU: $50

  // Reaktivní aktualizace: přidáme novou objednávku
  await orders.insert({ id: '5', status: 'pending', total: 75, region: 'US' });
  await logic.settle();

  console.log('\nAfter new pending order:');
  for (const row of logic.queryView('statusTotals')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count} orders)`);
  }
  // After new pending order:
  //   paid: $450 (3 orders)
  //   pending: $125 (2 orders)

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Mějme bucket `transactions` s poli `id`, `category` (string) a `amount` (number). Definujte dva pohledy:

1. **`categoryTotals`** — seskupení podle `category`, zobrazit `category`, `total` (součet) a `count`
2. **`regionalBreakdown`** — pokud transakce mají i pole `region`, seskupení podle `category` i `region`, zobrazit všechna tři pole plus `total`

<details>
<summary>Řešení</summary>

```typescript
await logic.defineView({
  name: 'categoryTotals',
  from: { t: 'transactions' },
  groupBy: 't.category',
  select: {
    category: 't.category',
    total: { $sum: 't.amount' },
    count: { $count: '*' },
  },
});

await logic.defineView({
  name: 'regionalBreakdown',
  from: { t: 'transactions' },
  groupBy: ['t.category', 't.region'],
  select: {
    category: 't.category',
    region: 't.region',
    total: { $sum: 't.amount' },
  },
});
```

**Klíčové body:**

- Seskupení podle jednoho pole používá řetězec: `'t.category'`
- Seskupení podle více polí používá pole: `['t.category', 't.region']`
- Pole skupinového klíče se v `select` uvádějí jako prosté reference
- Agregátní operátory (`$sum`, `$count`) počítají přes záznamy v každé skupině

</details>

## Shrnutí

- **`groupBy`** rozděluje záznamy do skupin podle jednoho nebo více polí
- Jedno pole: `groupBy: 'o.status'` — jeden řádek na každý unikátní status
- Více polí: `groupBy: ['o.status', 'o.region']` — jeden řádek na každou unikátní kombinaci (status, region)
- **`select`** ve seskupených pohledech obsahuje **pole skupinového klíče** (prosté reference) a **agregátní výrazy**
- **`where`** filtry se aplikují **před** seskupením — do skupin se dostanou jen odpovídající záznamy
- **`orderBy`** a **`limit`** se aplikují **po** seskupení — řadí a omezují výsledky skupin
- Agregace z jednoho zdroje používá strategii **`incremental-aggregate`** pro efektivní reaktivní aktualizace
- Změny polí v groupBy **přesunou** záznamy mezi skupinami automaticky

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition`, `groupBy`
- [Operators](../../reference/operators.md) — Agregátní operátory (`$sum`, `$avg`, `$min`, `$max`, `$count`)

---

Další: [Agregátní operátory](./02-agregatni-operatory.md)
