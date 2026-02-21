# Výkon

noex-logic je navržen primárně pro správnost, ale existují vzory a kompromisy, které je třeba mít na paměti, jak vaše data rostou. Tato kapitola pokrývá praktické tipy na optimalizaci, paměťové aspekty a jak benchmarkovat vaše nastavení.

## Co se naučíte

- Jak minimalizovat zbytečná obnovení pohledů
- Paměťová náročnost inkrementálních indexů
- Kdy použít `reactive: true` vs. dotazování na vyžádání přes `queryView()`
- Jak `settle()` interaguje s výkonem
- Vzory pro benchmarking vašeho konkrétního workloadu

## Redukce obnovení pohledů

Každý reaktivní pohled se přihlásí k odběru událostí store na svých zdrojových bucketech. Každá událost spustí buď inkrementální deltu, nebo úplný přepočet. Zbytečnou práci můžete omezit:

### 1. Používejte specifické WHERE podmínky

Jednoduché podmínky rovnosti umožňují včasné filtrování — ViewManager může přeskočit delty, které zjevně neodpovídají:

```typescript
// Dobře: jednoduchá rovnost — ViewManager může přeskočit události,
// kde o.status !== 'active'
await logic.defineView({
  name: 'activeOrders',
  from: { o: 'orders' },
  where: { 'o.status': 'active' },
  select: { id: 'o.id', total: 'o.total' },
  reactive: true,
});
```

Složité podmínky (`$gt`, `$or`, `$and`) se vždy vyhodnocují — ViewManager je nemůže zkratovat bez spuštění výrazu.

### 2. Používejte reactive: true pouze tehdy, když je to potřeba

Pokud pohled dotazujete jen příležitostně (např. po kliknutí na tlačítko nebo při načtení stránky), nepotřebujete reaktivitu:

```typescript
// Bez reaktivity — pohled se vypočítá jednou při definici
// a dotazuje se na vyžádání
await logic.defineView({
  name: 'monthlyReport',
  from: { o: 'orders' },
  groupBy: 'o.month',
  select: {
    month: 'o.month',
    total: { $sum: 'o.amount' },
  },
  // reactive: false (výchozí)
});

// Dotaz dle potřeby — vrátí snímek z doby definice
const report = logic.queryView('monthlyReport');
```

Nereaktivní pohledy se nepřihlašují k odběru událostí store, takže mají nulovou režii po počáteční materializaci. Nevýhodou je, že vrací zastaralá data — výsledky odrážejí stav v okamžiku definice.

### 3. Omezujte velikost výsledků

Použijte `limit` pro omezení počtu výsledků:

```typescript
await logic.defineView({
  name: 'top10Products',
  from: { p: 'products' },
  select: { name: 'p.name', revenue: 'p.revenue' },
  orderBy: [{ field: 'revenue', direction: 'desc' }],
  limit: 10,
  reactive: true,
});
```

`limit` se aplikuje po řazení, takže funguje jako SQL `ORDER BY ... LIMIT`.

### 4. Minimalizujte řetězce pohled-na-pohled

Pohledy odkazující na jiné pohledy (`@viewName`) vždy používají strategii `full`, což znamená, že každá změna ve zdrojových datech spustí kompletní opětovné spuštění celého řetězce. Udržujte řetězce krátké:

```text
✓ bucket → pohled A → pohled B (2 úrovně — přijatelné)
✗ bucket → pohled A → pohled B → pohled C → pohled D (4 úrovně — každá změna kaskáduje)
```

Pokud je to možné, zploštěte řetězec do jednoho pohledu s joiny.

## Paměťová náročnost

Každá strategie materializace má odlišné paměťové charakteristiky:

### incremental-simple

- Jeden záznam `Map<key, outputRecord>` na každý odpovídající zdrojový záznam
- Paměť: úměrná počtu výsledků
- Roste/zmenšuje se s vkládáním/mazáním záznamů

### incremental-join

- Jeden `JoinIndex` per alias v klauzuli `from`
- Každý index má dvě Mapy: `byJoinValue` a `bySourceKey`
- Plus mapa `sourceToComposites` sledující, ve kterých složených záznamech se každý zdroj účastní
- Paměť: úměrná (počet zdrojových záznamů) * (počet aliasů)

### incremental-aggregate

- Jedna mapa `sourceRows` (všechny kvalifikující zdrojové záznamy)
- Jedna mapa `sourceToGroup` (zdrojový klíč → klíč skupiny)
- Jedna mapa `groupMembers` (klíč skupiny → Set zdrojových klíčů)
- Jedna mapa `groupResults` (klíč skupiny → výstupní záznam)
- Paměť: úměrná počtu zdrojových záznamů + počtu skupin

### full (žádný index)

- Uchovává pouze výstupní pole — žádný inkrementální index
- Paměť: úměrná počtu výsledků
- Ale každé obnovení dočasně znovu načte všechna zdrojová data

## Vypočítané položky: dávkování aktualizací

Vypočítané položky přepočítají všechny položky záznamu v jedné aktualizaci:

```typescript
await logic.defineComputed('orders', {
  subtotal:  { depends: ['qty', 'unitPrice'], expr: { $multiply: ['$qty', '$unitPrice'] } },
  tax:       { depends: ['qty', 'unitPrice'], expr: { $multiply: [{ $multiply: ['$qty', '$unitPrice'] }, 0.21] } },
  total:     { depends: ['subtotal', 'tax'],  expr: { $add: ['$subtotal', '$tax'] } },
});
```

Tyto tři položky jsou seřazeny topologicky (`subtotal` → `tax` → `total`) a vypočítány v jednom průchodu. Výsledkem je jedno volání `bucket.update()`, které emituje jednu událost `updated` — nikoli tři.

## Chování settle

`logic.settle()` je smyčka, která čeká, dokud **veškerá** asynchronní práce neskončí:

```text
  logic.settle()
      │
      ├─ computed.settle()
      │   ├─ store.settle()      ← čekání na nevyřízené dotazy store
      │   └─ while (inflight > 0):
      │       await all inflight recomputations
      │       store.settle()     ← znovu, pro případ, že přepočty spustily další
      │
      └─ views.settle()
          ├─ store.settle()
          └─ while (inflight > 0):
              await all inflight view refreshes
              store.settle()
```

V produkci typicky `settle()` nevoláte — systém je eventuálně konzistentní. V testech je `settle()` nezbytný pro deterministické aserce.

## Vzor pro benchmarking

Pro měření dopadu konkrétní definice pohledu nebo vypočítané položky použijte tento vzor:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function benchmark() {
  const store = await Store.start({ name: 'bench' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      category: { type: 'string', required: true },
      amount:   { type: 'number', required: true },
    },
  });

  // Naplnění dat
  const bucket = store.bucket('orders');
  for (let i = 0; i < 10000; i++) {
    await bucket.insert({
      id: String(i),
      category: ['A', 'B', 'C'][i % 3],
      amount: Math.random() * 1000,
    });
  }

  // Měření definice pohledu (zahrnuje počáteční materializaci)
  const defineStart = performance.now();
  await logic.defineView({
    name: 'categoryTotals',
    from: { o: 'orders' },
    groupBy: 'o.category',
    select: {
      category: 'o.category',
      total: { $sum: 'o.amount' },
      count: { $count: '*' },
    },
    reactive: true,
  });
  const defineTime = performance.now() - defineStart;
  console.log(`Definice + materializace: ${defineTime.toFixed(1)}ms`);

  // Měření inkrementální aktualizace
  const updateStart = performance.now();
  await bucket.insert({ id: '99999', category: 'A', amount: 500 });
  await logic.settle();
  const updateTime = performance.now() - updateStart;
  console.log(`Inkrementální aktualizace: ${updateTime.toFixed(1)}ms`);

  // Měření dotazu
  const queryStart = performance.now();
  const results = logic.queryView('categoryTotals');
  const queryTime = performance.now() - queryStart;
  console.log(`Dotaz: ${queryTime.toFixed(3)}ms (${results.length} skupin)`);

  await logic.destroy();
  await store.stop();
}

benchmark();
```

## Cvičení

Máte aplikaci s těmito pohledy:

1. `recentOrders` — posledních 100 objednávek, reaktivní, jeden zdroj
2. `customerRevenue` — příjmy seskupené podle zákazníka, reaktivní, join (orders + customers)
3. `dashboardSummary` — odkazuje na `@customerRevenue`, reaktivní

Určete strategii pro každý pohled a navrhněte jednu optimalizaci.

<details>
<summary>Řešení</summary>

**Strategie:**

1. `recentOrders` → **incremental-simple** (jeden zdroj, bez groupBy, bez referencí na pohled)
2. `customerRevenue` → **full** (více zdrojů + groupBy)
3. `dashboardSummary` → **full** (reference pohled-na-pohled)

**Návrhy optimalizace:**

- `customerRevenue` používá `full`, protože má join I groupBy. Pokud můžete jméno zákazníka předpřipojit do bucketu objednávek (např. jako denormalizovanou položku `customerName`), můžete to zredukovat na jeden zdroj s groupBy a povýšit na **incremental-aggregate**.
- `dashboardSummary` je řetězec pohledů — každá změna v objednávkách spustí úplný přepočet `customerRevenue`, a poté úplný přepočet `dashboardSummary`. Zvažte sloučení do jednoho pohledu nebo nastavení `dashboardSummary` jako nereaktivního (dotazujte ho na vyžádání).
- `recentOrders` s `limit: 100` už má přirozený strop výsledků, což je dobře.

</details>

## Shrnutí

- Používejte **jednoduchou rovnost** ve `where` pro umožnění optimalizace přeskočení delty
- Používejte **`reactive: true`** pouze pro pohledy, které potřebují živé aktualizace — nereaktivní pohledy mají nulovou režii aktualizací
- Používejte **`limit`** pro omezení velikosti výsledků
- **Minimalizujte řetězce pohledů** — každá úroveň používá strategii `full`
- Vypočítané položky jsou **dávkovány** — více položek na záznam produkuje jednu událost aktualizace store
- **`settle()`** se opakuje, dokud není systém v klidu — používejte ho v testech, ne typicky v produkci
- Benchmarkujte s reálnými objemy dat, abyste pochopili vaše konkrétní kompromisy

## Reference API

- [Odvozené pohledy](../../reference/derived-views.md) — `DerivedViewDefinition`, `explainView()`
- [Logic](../../reference/logic.md) — `settle()`

---

Další: [Fakturační systém](../12-projekty/01-fakturacni-system.md)
