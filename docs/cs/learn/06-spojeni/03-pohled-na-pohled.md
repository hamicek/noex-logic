# Reference pohled-na-pohled

Někdy potřebujete postavit pohled nad výsledky jiného pohledu — filtrovat souhrn, kombinovat předspojený pohled s dalšími daty nebo vytvářet vrstvené abstrakce. Reference pohled-na-pohled umožňují použít existující pohled jako datový zdroj, stejně jako bucket.

## Co se naučíte

- Jak odkazovat na jiný pohled syntaxí `@viewName`
- Jak reference pohled-na-pohled fungují v pipeline
- Jak vás detekce cyklických závislostí chrání
- Kdy použít vrstvené pohledy vs. jeden složitý pohled
- Výkonnostní důsledky referencí na pohledy

## Syntaxe `@`

Pro odkaz na jiný pohled jako datový zdroj přidejte prefix `@` k názvu pohledu v položce `from`:

```typescript
from: { ab: '@accountBalances' }
//            ^
//            prefix @ = reference na pohled (ne bucket)
```

Bez prefixu `@` systém hledá bucket. S ním systém čte aktuální výsledky odkazovaného pohledu, jako by to byly záznamy v bucketu.

## Budování vrstvených pohledů

Běžným vzorem je nejprve vytvořit souhrnný pohled a poté ho filtrovat nebo transformovat:

```typescript
// Vrstva 1: Spojení + agregace (bucket → souhrn)
await logic.defineView({
  name: 'accountBalances',
  from: { je: 'journal_entries', a: 'accounts' },
  join: { 'je.accountId': 'a.id' },
  groupBy: 'je.accountId',
  select: {
    accountName: 'a.name',
    balance: { $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }] },
  },
});

// Vrstva 2: Filtr souhrnu (pohled → filtrovaný pohled)
await logic.defineView({
  name: 'positiveBalances',
  from: { ab: '@accountBalances' },
  where: { 'ab.balance': { $gt: 0 } },
  select: {
    accountName: 'ab.accountName',
    balance: 'ab.balance',
  },
});
```

Druhý pohled zpracovává výsledky prvního pohledu jako svá vstupní data:

```text
  journal_entries + accounts
           │
           ▼
  ┌────────────────────┐
  │  accountBalances    │  (join + groupBy + agregace)
  │  ────────────────── │
  │  Cash:     500      │
  │  Revenue: -300      │
  │  Expenses: 200      │
  └────────┬───────────┘
           │
           ▼
  ┌────────────────────┐
  │  positiveBalances   │  (filtr balance > 0)
  │  ────────────────── │
  │  Cash:     500      │
  │  Expenses: 200      │
  └────────────────────┘
```

## Řetězce pohledů

Můžete řetězit více úrovní — pohled A → pohled B → pohled C:

```typescript
// Úroveň 1: Základní data
await logic.defineView({
  name: 'view_a',
  from: { d: 'data' },
  select: { id: 'd.id', value: 'd.value' },
});

// Úroveň 2: Transformace
await logic.defineView({
  name: 'view_b',
  from: { a: '@view_a' },
  where: { 'a.value': { $gt: 10 } },
  select: { id: 'a.id', value: 'a.value' },
});

// Úroveň 3: Další transformace
await logic.defineView({
  name: 'view_c',
  from: { b: '@view_b' },
  select: {
    id: 'b.id',
    doubled: { $multiply: ['$b.value', 2] },
  },
});
```

Každá úroveň má přístup k výstupním položkám předchozí úrovně (jak jsou definovány v jejím `select`).

## Detekce cyklických závislostí

Systém detekuje a odmítá cyklické reference při definici:

```typescript
// Sebereference — okamžitě odmítnuta
await logic.defineView({
  name: 'self_ref',
  from: { s: '@self_ref' },
  select: { id: 's.id' },
});
// Vyhodí: CyclicViewDependencyError
```

Nepřímé cykly jsou také detekovány:

```typescript
// A závisí na B, B závisí na A — nepřímý cyklus
await logic.defineView({
  name: 'view_x',
  from: { y: '@view_y' },   // view_y neexistuje nebo závisí na view_x
  select: { id: 'y.id' },
});
// Vyhodí: CyclicViewDependencyError (pokud view_y odkazuje na view_x)
```

Odkaz na neexistující pohled také vyhodí chybu:

```typescript
await logic.defineView({
  name: 'broken',
  from: { x: '@nonexistent' },
  select: { id: 'x.id' },
});
// Vyhodí: ViewError — referenced view "nonexistent" does not exist
```

## Introspekce: Závislosti

Použijte `explainView()` pro zobrazení, na kterých pohledech pohled závisí:

```typescript
const explanation = logic.explainView('positiveBalances');
console.log(explanation.dependencies);
// ['accountBalances']
```

To je užitečné pro pochopení grafu pohledů a ladění problémů.

## Výkonnostní poznámky

Reference pohled-na-pohled vždy používají strategii **`full`** materializace. To znamená, že závislý pohled přepočítá všechny své výsledky pokaždé, když se zdrojový pohled změní — nepoužívá inkrementální aktualizace.

| Typ pohledu | Strategie |
|-------------|-----------|
| Jeden bucket, bez groupBy | `incremental-simple` |
| Dva buckety, bez groupBy | `incremental-join` |
| Jeden bucket s groupBy | `incremental-aggregate` |
| **Reference na pohled** | **`full`** |
| Více zdrojů s groupBy | `full` |

Pro malé až střední výsledkové sady je plná materializace rychlá. Pro velké výsledkové sady, které se často mění, zvažte sloučení operací do jedné definice pohledu místo vrstvení.

## Kdy vrstvit vs. kombinovat

**Použijte vrstvené pohledy, když:**

- Mezipohled je užitečný sám o sobě (dotazován nezávisle)
- Logika je složitá a snáze pochopitelná v krocích
- Různí spotřebitelé potřebují různé podmnožiny stejného základního pohledu

**Použijte jeden pohled, když:**

- Meziresultáty nejsou potřeba nezávisle
- Výkon je kritický a datová sada je velká
- Kombinovaná logika není příliš složitá

## Kompletní příklad: Účetní dashboard

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'view-ref-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('accounts', {
    key: 'id',
    schema: {
      id:   { type: 'string', required: true },
      name: { type: 'string', required: true },
      type: { type: 'string', required: true },
    },
  });

  await store.defineBucket('journal_entries', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      accountId: { type: 'string', required: true },
      debit:     { type: 'number', required: true },
      credit:    { type: 'number', required: true },
    },
  });

  const accounts = store.bucket('accounts');
  const entries = store.bucket('journal_entries');

  await accounts.insert({ id: 'a1', name: 'Cash', type: 'asset' });
  await accounts.insert({ id: 'a2', name: 'Revenue', type: 'income' });
  await accounts.insert({ id: 'a3', name: 'Rent', type: 'expense' });

  await entries.insert({ id: 'e1', accountId: 'a1', debit: 1000, credit: 0 });
  await entries.insert({ id: 'e2', accountId: 'a2', debit: 0, credit: 800 });
  await entries.insert({ id: 'e3', accountId: 'a1', debit: 0, credit: 300 });
  await entries.insert({ id: 'e4', accountId: 'a3', debit: 300, credit: 0 });

  // Vrstva 1: Zůstatky účtů (join + groupBy)
  await logic.defineView({
    name: 'accountBalances',
    from: { je: 'journal_entries', a: 'accounts' },
    join: { 'je.accountId': 'a.id' },
    groupBy: 'je.accountId',
    select: {
      accountName: 'a.name',
      accountType: 'a.type',
      balance: { $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }] },
    },
  });

  console.log('All Account Balances:');
  for (const row of logic.queryView('accountBalances')) {
    const r = row as any;
    console.log(`  ${r.accountName} (${r.accountType}): $${r.balance}`);
  }
  // All Account Balances:
  //   Cash (asset): $700
  //   Revenue (income): $-800
  //   Rent (expense): $300

  // Vrstva 2: Pouze kladné zůstatky
  await logic.defineView({
    name: 'positiveBalances',
    from: { ab: '@accountBalances' },
    where: { 'ab.balance': { $gt: 0 } },
    select: {
      accountName: 'ab.accountName',
      balance: 'ab.balance',
    },
    orderBy: [{ field: 'balance', direction: 'desc' }],
  });

  console.log('\nPositive Balances:');
  for (const row of logic.queryView('positiveBalances')) {
    const r = row as any;
    console.log(`  ${r.accountName}: $${r.balance}`);
  }
  // Positive Balances:
  //   Cash: $700
  //   Rent: $300

  // Vrstva 2 (alt): Pouze nákladové účty
  await logic.defineView({
    name: 'expenseBalances',
    from: { ab: '@accountBalances' },
    where: { 'ab.accountType': 'expense' },
    select: {
      accountName: 'ab.accountName',
      spent: 'ab.balance',
    },
  });

  console.log('\nExpense Balances:');
  for (const row of logic.queryView('expenseBalances')) {
    const r = row as any;
    console.log(`  ${r.accountName}: $${r.spent}`);
  }
  // Expense Balances:
  //   Rent: $300

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Máte bucket `sales` (položky: `id`, `region`, `amount`) a pohled s názvem `regionalTotals`, který seskupuje prodeje podle regionu a sčítá částky. Definujte pohled s názvem `topRegions`, který:

1. Odkazuje na `@regionalTotals`
2. Filtruje regiony, kde `total` je větší než 1000
3. Zobrazuje `region` a `total`
4. Řadí podle `total` sestupně, omezeno na 3 výsledky

<details>
<summary>Řešení</summary>

```typescript
await logic.defineView({
  name: 'topRegions',
  from: { rt: '@regionalTotals' },
  where: { 'rt.total': { $gt: 1000 } },
  select: {
    region: 'rt.region',
    total: 'rt.total',
  },
  orderBy: [{ field: 'total', direction: 'desc' }],
  limit: 3,
});
```

**Klíčové body:**

- `@regionalTotals` odkazuje na existující pohled
- Alias `rt` dává krátký název výsledkům pohledu
- `where`, `orderBy` a `limit` fungují stejně jako u pohledů nad buckety
- Výstupní položky (`region`, `total`) musí odpovídat tomu, co `regionalTotals` produkuje ve svém `select`

</details>

## Shrnutí

- **`@viewName`** ve `from` odkazuje na výsledky jiného pohledu jako vstupní data
- Reference pohled-na-pohled umožňují budovat **vrstvené** abstrakce: souhrn → filtr → dashboard
- **Řetězce** jsou podporovány: pohled A → pohled B → pohled C (libovolná hloubka)
- **Cyklické reference** jsou detekovány při definici — sebereference i nepřímé cykly vyhodí `CyclicViewDependencyError`
- Odkaz na **neexistující pohled** vyhodí `ViewError`
- **`explainView()`** zobrazuje závislosti pro ladění
- Reference na pohledy vždy používají **`full` materializaci** — pro výkonnostně kritické cesty zvažte sloučení do jednoho pohledu
- **Vrstvěte**, když jsou meziresultáty užitečné nezávisle; **kombinujte**, když záleží pouze na konečném výsledku

## API Reference

- [Odvozené pohledy](../../reference/derived-views.md) — `DerivedViewDefinition`, syntaxe `@viewName`
- [View Manager](../../reference/view-manager.md) — `explainView()`, `CyclicViewDependencyError`

---

Další: [Základy GroupBy](../07-agregace/01-zaklady-groupby.md)
