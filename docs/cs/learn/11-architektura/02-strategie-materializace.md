# Strategie materializace

Když reaktivní pohled detekuje změnu dat, potřebuje aktualizovat své výsledky. Naivní přístup — znovu načíst všechna zdrojová data a znovu spustit celý dotaz — funguje, ale nešáluje. noex-logic vybírá optimální strategii materializace na základě definice pohledu, používá inkrementální aktualizace, pokud je to možné, a vrací se k úplnému přepočtu, když je to nutné.

## Co se naučíte

- Čtyři strategie materializace a kdy se která zvolí
- Jak `selectStrategy()` rozhoduje
- Jak fungují inkrementální indexy pro jednotlivé strategie
- Jak použít `explainView()` k inspekci struktury pohledu
- Kompromisy: paměť vs. rychlost aktualizace

## Čtyři strategie

| Strategie | Kdy se použije | Chování při aktualizaci |
|-----------|---------------|------------------------|
| `incremental-simple` | Jeden zdroj, bez groupBy, bez referencí na pohled | Přidání/odebrání/aktualizace jednotlivých záznamů v indexu |
| `incremental-join` | Více zdrojů, bez groupBy, bez referencí na pohled | Udržování join indexů per alias, rozšíření/zúžení při deltě |
| `incremental-aggregate` | Jeden zdroj s groupBy, bez referencí na pohled | Sledování příslušnosti ke skupinám, přepočet pouze dotčených skupin |
| `full` | Reference pohled-na-pohled, nebo více zdrojů + groupBy | Znovu načíst všechny zdroje a znovu spustit zkompilovaný dotaz |

## Výběr strategie

Strategie se vybírá automaticky při volání `defineView()`:

```text
  defineView(definition)
      │
      ├─ Má @viewRef ve from?  ─── ANO ──► full
      │
      ├─ Má groupBy?
      │   ├─ Více zdrojů?      ─── ANO ──► full
      │   └─ Jeden zdroj?      ─── ANO ──► incremental-aggregate
      │
      ├─ Více zdrojů?          ─── ANO ──► incremental-join
      │
      └─ Jeden zdroj            ─────────► incremental-simple
```

V kódu je to funkce `selectStrategy()`:

```typescript
function selectStrategy(def: DerivedViewDefinition): ViewStrategy {
  const sources = Object.keys(def.from).length;
  const hasGroupBy = def.groupBy != null;
  const hasViewRef = Object.values(def.from).some(s => s.startsWith('@'));

  if (hasViewRef) return 'full';
  if (hasGroupBy) {
    if (sources > 1) return 'full';
    return 'incremental-aggregate';
  }
  if (sources > 1) return 'incremental-join';
  return 'incremental-simple';
}
```

## incremental-simple

Nejjednodušší a nejrychlejší strategie. Udržuje Mapu ze zdrojového klíče záznamu na výstupní záznam:

```text
  Zdroj: bucket orders
  ┌──────┬────────┬───────┐
  │ key  │ status │ total │
  ├──────┼────────┼───────┤
  │ o1   │ paid   │ 100   │
  │ o2   │ draft  │ 200   │
  │ o3   │ paid   │ 50    │
  └──────┴────────┴───────┘

  Pohled: paidOrders (where status = 'paid')
  Index (Map<key, output>):
  ┌──────┬───────────────────┐
  │ o1   │ { id: 'o1', total: 100 } │
  │ o3   │ { id: 'o3', total: 50 }  │
  └──────┴───────────────────┘
```

Operace s deltou:

| Událost | Akce |
|---------|------|
| `inserted` | Vyhodnotit WHERE → pokud odpovídá, přidat do indexu |
| `deleted` | Odebrat z indexu podle klíče |
| `updated` | Odebrat starý záznam, vyhodnotit WHERE → pokud odpovídá, přidat nový záznam |

Žádný úplný přepočet není potřeba — každá mutace se dotkne přesně jednoho záznamu v indexu.

**Nejlepší pro:** filtrované/projektované pohledy nad jedním bucketem (nejčastější případ).

## incremental-join

Udržuje `JoinIndex` per alias, který sleduje dvě mapování:

```text
  Zdroj: orders + customers

  JoinIndex pro alias 'o' (orders):
  ┌─────────────────────────────────────────────┐
  │ byJoinValue: customerId → Set<orderKey>     │
  │   'c1' → { 'o1', 'o3' }                    │
  │   'c2' → { 'o2' }                          │
  │                                              │
  │ bySourceKey: orderKey → { joinValue, record }│
  │   'o1' → { joinValue: 'c1', record: {...} } │
  │   'o2' → { joinValue: 'c2', record: {...} } │
  │   'o3' → { joinValue: 'c1', record: {...} } │
  └─────────────────────────────────────────────┘

  JoinIndex pro alias 'c' (customers):
  ┌─────────────────────────────────────────────┐
  │ byJoinValue: id → Set<customerKey>          │
  │   'c1' → { 'c1' }                          │
  │   'c2' → { 'c2' }                          │
  │                                              │
  │ bySourceKey: customerKey → { joinValue, ... }│
  │   'c1' → { joinValue: 'c1', record: {...} } │
  │   'c2' → { joinValue: 'c2', record: {...} } │
  └─────────────────────────────────────────────┘
```

Když se vloží objednávka s `customerId: 'c1'`:
1. Vyhledejte `'c1'` v JoinIndexu zákazníků → najděte záznam zákazníka
2. Zkombinujte objednávku + zákazníka → vytvořte výstupní řádek
3. Sledujte, které složené klíče odkazují na tento zdrojový klíč

Když se zákazník aktualizuje:
1. Najděte všechny objednávky odkazující na tohoto zákazníka (přes `byJoinValue`)
2. Přestavte tyto složené řádky
3. Aktualizujte výstup

**Nejlepší pro:** pohledy spojující 2+ buckety bez agregace.

## incremental-aggregate

Sleduje příslušnost ke skupinám a přepočítá pouze dotčenou skupinu:

```text
  Zdroj: orders s groupBy: 'category'

  Sledování skupin:
  ┌──────────────────────────────────────────────┐
  │ sourceToGroup: orderKey → groupKey            │
  │   'o1' → 'electronics'                       │
  │   'o2' → 'books'                             │
  │   'o3' → 'electronics'                       │
  │                                               │
  │ groupMembers: groupKey → Set<orderKey>        │
  │   'electronics' → { 'o1', 'o3' }             │
  │   'books'       → { 'o2' }                   │
  │                                               │
  │ groupResults: groupKey → výstupní záznam      │
  │   'electronics' → { category: '...', total: 150 }│
  │   'books'       → { category: '...', total: 200 }│
  └──────────────────────────────────────────────┘
```

Když se vloží objednávka do `'electronics'`:
1. Přidat do `sourceToGroup` a `groupMembers`
2. Shromáždit všechny záznamy `'electronics'` ze `sourceRows`
3. Přepočítat agregační výrazy (`$sum`, `$avg` atd.) pouze pro tuto skupinu
4. Aktualizovat `groupResults`

Když se objednávka přesune z `'electronics'` do `'books'` (aktualizace):
1. Odebrat ze staré skupiny, přidat do nové skupiny
2. Přepočítat obě dotčené skupiny

**Nejlepší pro:** pohledy s `groupBy` a agregačními operátory nad jedním zdrojem.

## full

Záložní strategie — znovu načte všechna zdrojová data a znovu spustí zkompilovanou funkci pohledu:

```text
  Událost store → ViewManager
      │
      ├─ Načíst všechny zdrojové záznamy (pro každý alias)
      ├─ Spustit zkompilovanou funkci pohledu
      ├─ Nahradit všechny kešované výsledky
      └─ Notifikovat odběratele
```

Použije se, když:
- **Reference pohled-na-pohled** (`@viewName`) — nelze namapovat deltu z podkladového bucketu na výstup mezilehlého pohledu
- **Více zdrojů + groupBy** — inkrementální agregace přes spojené zdroje je složitá a náchylná k chybám

I u `full` pohledů se pohled znovu spustí pouze tehdy, když dojde k relevantní události store — nepoužívá se polling.

## Použití explainView()

Použijte `explainView()` k inspekci struktury pohledu:

```typescript
const logic = await Logic.start({ store });

await logic.defineView({
  name: 'orderSummary',
  from: { o: 'orders', c: 'customers' },
  join: { 'o.customerId': 'c.id' },
  where: { 'o.status': 'paid' },
  groupBy: 'c.name',
  select: {
    customer: 'c.name',
    totalRevenue: { $sum: 'o.total' },
    orderCount: { $count: '*' },
  },
  reactive: true,
});

const explanation = logic.explainView('orderSummary');
console.log(explanation);
// {
//   name: 'orderSummary',
//   sources: { o: 'orders', c: 'customers' },
//   joins: { 'o.customerId': 'c.id' },
//   filters: { 'o.status': 'paid' },
//   groupBy: ['c.name'],
//   select: { customer: 'c.name', totalRevenue: { $sum: 'o.total' }, orderCount: { $count: '*' } },
//   dependencies: []
// }
```

Pole `dependencies` obsahuje seznam referencí pohled-na-pohled. Pokud `from` obsahuje `@salesSummary`, pak `dependencies` bude obsahovat `['salesSummary']`.

## Kompromisy

| Strategie | Paměťová náročnost | Rychlost aktualizace | Kdy preferovat |
|-----------|-------------------|---------------------|----------------|
| `incremental-simple` | Nízká (jedna Mapa) | O(1) na deltu | Většina pohledů — jeden zdroj, filtrované/projektované |
| `incremental-join` | Střední (index per alias) | O(fan-out joinu) na deltu | Pohledy s více zdroji bez agregace |
| `incremental-aggregate` | Střední (sledování skupin) | O(velikost skupiny) na deltu | Seskupené pohledy — přepočítá se pouze dotčená skupina |
| `full` | Nízká (žádný index) | O(celková data) na obnovení | Řetězce pohledů, složité agregace přes více zdrojů |

V praxi je většina pohledů `incremental-simple`. Výběr strategie je automatický — nemusíte ji specifikovat.

## Cvičení

Pro každou definici pohledu níže určete, která strategie bude zvolena:

1. Jeden zdroj, bez groupBy, bez referencí na pohled, s `where`
2. Dva zdroje s joinem, bez groupBy
3. Jeden zdroj s `groupBy: 'category'`
4. Jeden zdroj s `from: { s: '@salesView' }` (pohled-na-pohled)
5. Dva zdroje s joinem a `groupBy: 'region'`

<details>
<summary>Řešení</summary>

1. **`incremental-simple`** — jeden zdroj, bez groupBy, bez referencí na pohled
2. **`incremental-join`** — více zdrojů, bez groupBy, bez referencí na pohled
3. **`incremental-aggregate`** — jeden zdroj s groupBy, bez referencí na pohled
4. **`full`** — má referenci na pohled (`@salesView`)
5. **`full`** — více zdrojů + groupBy

Rozhodovací strom vždy nejprve kontroluje reference na pohledy, pak groupBy, a poté počet zdrojů.

</details>

## Shrnutí

- noex-logic automaticky vybírá optimální strategii materializace pro každý pohled
- **incremental-simple**: nejrychlejší — jeden zdroj → přímé vyhledání v indexu podle klíče záznamu
- **incremental-join**: duální indexy per alias → rozšíření/zúžení při změnách join pole
- **incremental-aggregate**: sledování skupin → přepočet pouze dotčených skupin
- **full**: záložní strategie pro řetězce pohledů a složité agregace přes více zdrojů
- Všechny strategie se vrací k úplnému přepočtu, pokud inkrementální aplikace delty selže
- Použijte `explainView()` k inspekci zdrojů, joinů, filtrů a závislostí

## Reference API

- [Odvozené pohledy](../../reference/derived-views.md) — `DerivedViewDefinition`, `explainView()`

---

Další: [Výkon](./03-vykon.md)
