# Složité agregace

Jednotlivé agregátní operátory jsou mocné, ale reálná analytika často potřebuje víc: kombinovat joiny s groupBy, vnořovat výrazy do agregátů, filtrovat před seskupením a omezovat výstup na top N skupin. Tato kapitola to všechno spojuje dohromady.

## Co se naučíte

- Jak kombinovat joiny s `groupBy` pro agregace napříč buckety
- Jak vnořovat výrazy do agregátních `select` polí
- Jak `where` spolupracuje s `groupBy` (filtrování před seskupením)
- Jak `orderBy` a `limit` fungují s agregovanými výsledky
- Praktické vzory pro analytické pohledy

## Joiny + GroupBy

Běžný vzor: spojit dva zdroje a pak agregovat. Například sečíst účetní záznamy seskupené podle účtu, s názvy účtů ze samostatného bucketu:

```typescript
{
  from: { je: 'journal_entries', a: 'accounts' },
  join: { 'je.accountId': 'a.id' },
  groupBy: 'je.accountId',
  select: {
    accountName: 'a.name',
    totalDebit:  { $sum: 'je.debit' },
    totalCredit: { $sum: 'je.credit' },
  },
}
```

Pipeline: nejprve **join**, pak **seskupení** spojených řádků, potom **select** s agregáty.

```text
  journal_entries × accounts (join)
           │
           ▼
  ┌──────────────────────────────────────┐
  │ je.id │ je.accountId │ a.name       │
  │  e1   │     a1       │ Cash         │
  │  e2   │     a1       │ Cash         │
  │  e3   │     a2       │ Revenue      │
  └───────┴──────────────┴──────────────┘
           │
      groupBy: 'je.accountId'
           │
           ▼
  ┌────────────────────────────────────────┐
  │ accountName │ totalDebit │ totalCredit │
  │ Cash        │    300     │     50      │
  │ Revenue     │      0     │    250      │
  └────────────────────────────────────────┘
```

V `select` můžete odkazovat na pole z libovolného aliasu: `a.name` pochází z připojeného bucketu `accounts` (převzato z reprezentativního řádku ve skupině), zatímco `$sum` agreguje přes všechny řádky ve skupině.

## Vnořené výrazy v agregátech

Agregátní operátory můžete vnořit do jiných výrazů pro výpočet odvozených hodnot:

```typescript
select: {
  accountId: 'je.accountId',
  balance: {
    $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }],
  },
}
```

Tím se pro každou skupinu vypočítá `SUM(debit) - SUM(credit)` — výpočet zůstatku.

Další příklady:

```typescript
// Průměr se zaokrouhlením
avgPrice: {
  $round: [{ $avg: 'o.price' }, 2],
}

// Procento: počet ve skupině / celkový počet (s použitím konstanty)
// (vyžaduje znát celkový počet předem nebo ho vypočítat v samostatném pohledu)

// Kombinace: ziskové rozpětí podle kategorie
profitMargin: {
  $round: [
    { $multiply: [
      { $divide: [
        { $subtract: [{ $sum: 'p.revenue' }, { $sum: 'p.cost' }] },
        { $sum: 'p.revenue' },
      ]},
      100,
    ]},
    1,
  ],
}
```

## Filtrování před seskupením pomocí Where

Klauzule `where` filtruje záznamy **před** jejich zařazením do skupin. Do agregátů přispívají jen záznamy, které projdou filtrem:

```typescript
{
  from: { o: 'orders' },
  where: { 'o.region': 'EU' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    total:  { $sum: 'o.total' },
  },
}
```

```text
Všechny objednávky:
  [EU, paid, 100] [US, paid, 200] [EU, paid, 300] [US, pending, 150] [EU, pending, 50]
                       │                                  │
  where: 'o.region': 'EU'  ←── odfiltruje US objednávky
                       │
  Vyfiltrováno:
  [EU, paid, 100] [EU, paid, 300] [EU, pending, 50]
                       │
  groupBy: 'o.status'
                       │
  Výsledek:
    paid: $400 (100 + 300)
    pending: $50
```

Non-EU objednávky jsou vyloučeny před seskupením — neovlivňují součty.

## OrderBy + Limit na agregovaných pohledech

Po tom, co agregace vyprodukuje řádky skupin, `orderBy` je seřadí a `limit` omezí počet:

```typescript
{
  from: { o: 'orders' },
  groupBy: 'o.status',
  select: {
    status: 'o.status',
    total:  { $sum: 'o.total' },
  },
  orderBy: [{ field: 'total', direction: 'desc' }],
  limit: 2,
}
```

Tím získáte **top 2 skupiny podle celkové hodnoty** — vzor „top N", který je užitečný pro dashboardy.

S `reactive: true` se řazení a limit znovu aplikují po každé změně. Pokud se agregovaná hodnota skupiny změní a ta se posune do (nebo z) top N, výsledky se automaticky aktualizují.

## Volba strategie

Materializační strategie závisí na složitosti pohledu:

| Konfigurace | Strategie |
|-------------|-----------|
| Jeden zdroj + groupBy | `incremental-aggregate` |
| Více zdrojů + groupBy | `full` |
| Reference na pohled + groupBy | `full` |

Agregační pohledy z více zdrojů používají `full` materializaci, což znamená přepočítání všech výsledků při jakékoli změně zdroje. U velkých a často se měnících datasetů zvažte, zda join opravdu potřebujete, nebo zda můžete potřebná data předpočítat.

## Kompletní příklad: Finanční report

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'complex-agg-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('accounts', {
    key: 'id',
    schema: {
      id:   { type: 'string', required: true },
      name: { type: 'string', required: true },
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

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:     { type: 'string', required: true },
      status: { type: 'string', required: true },
      total:  { type: 'number', required: true },
      region: { type: 'string', required: true },
    },
  });

  const accounts = store.bucket('accounts');
  const entries = store.bucket('journal_entries');
  const orders = store.bucket('orders');

  // Účetní data
  await accounts.insert({ id: 'a1', name: 'Cash' });
  await accounts.insert({ id: 'a2', name: 'Revenue' });
  await accounts.insert({ id: 'a3', name: 'Expenses' });

  await entries.insert({ id: 'e1', accountId: 'a1', debit: 500, credit: 0 });
  await entries.insert({ id: 'e2', accountId: 'a1', debit: 300, credit: 0 });
  await entries.insert({ id: 'e3', accountId: 'a1', debit: 0, credit: 200 });
  await entries.insert({ id: 'e4', accountId: 'a2', debit: 0, credit: 600 });
  await entries.insert({ id: 'e5', accountId: 'a3', debit: 200, credit: 0 });

  // Data objednávek
  await orders.insert({ id: 'o1', status: 'paid', total: 300, region: 'EU' });
  await orders.insert({ id: 'o2', status: 'paid', total: 100, region: 'EU' });
  await orders.insert({ id: 'o3', status: 'paid', total: 200, region: 'US' });
  await orders.insert({ id: 'o4', status: 'pending', total: 150, region: 'EU' });
  await orders.insert({ id: 'o5', status: 'shipped', total: 250, region: 'US' });

  // 1. Join + GroupBy: Zůstatky účtů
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

  console.log('Account Balances:');
  for (const row of logic.queryView('accountBalances')) {
    const r = row as any;
    console.log(`  ${r.accountName}: $${r.balance}`);
  }
  // Account Balances:
  //   Cash: $600
  //   Revenue: $-600
  //   Expenses: $200

  // 2. Where + GroupBy: Celkové hodnoty pouze pro EU podle stavu
  await logic.defineView({
    name: 'euOrderTotals',
    from: { o: 'orders' },
    where: { 'o.region': 'EU' },
    groupBy: 'o.status',
    select: {
      status: 'o.status',
      total:  { $sum: 'o.total' },
      count:  { $count: '*' },
    },
    reactive: true,
  });

  console.log('\nEU Order Totals:');
  for (const row of logic.queryView('euOrderTotals')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total} (${r.count} orders)`);
  }
  // EU Order Totals:
  //   paid: $400 (2 orders)
  //   pending: $150 (1 orders)

  // 3. OrderBy + Limit: Top 2 stavy podle celkové hodnoty
  await logic.defineView({
    name: 'topStatuses',
    from: { o: 'orders' },
    groupBy: 'o.status',
    select: {
      status: 'o.status',
      total:  { $sum: 'o.total' },
    },
    orderBy: [{ field: 'total', direction: 'desc' }],
    limit: 2,
    reactive: true,
  });

  console.log('\nTop 2 Statuses by Total:');
  for (const row of logic.queryView('topStatuses')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total}`);
  }
  // Top 2 Statuses by Total:
  //   paid: $600
  //   shipped: $250

  // Zvýšení pending nad shipped
  await orders.insert({ id: 'o6', status: 'pending', total: 200, region: 'EU' });
  await logic.settle();

  console.log('\nAfter adding $200 pending order:');
  for (const row of logic.queryView('topStatuses')) {
    const r = row as any;
    console.log(`  ${r.status}: $${r.total}`);
  }
  // After adding $200 pending order:
  //   paid: $600
  //   pending: $350

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Mějme buckety `invoices` (pole: `id`, `customerId`, `total`, `status`) a `customers` (pole: `id`, `name`). Definujte pohled `customerReport`, který:

1. Spojí faktury se zákazníky
2. Seskupí podle `customerId`
3. Zobrazí `customerName`, `invoiceCount`, `totalSpent` (součet celkových částek) a `avgInvoice` (průměrná celková částka zaokrouhlená na 2 desetinná místa)
4. Seřadí podle `totalSpent` sestupně
5. Omezí na top 5 zákazníků

<details>
<summary>Řešení</summary>

```typescript
await logic.defineView({
  name: 'customerReport',
  from: { i: 'invoices', c: 'customers' },
  join: { 'i.customerId': 'c.id' },
  groupBy: 'i.customerId',
  select: {
    customerName: 'c.name',
    invoiceCount: { $count: '*' },
    totalSpent:   { $sum: 'i.total' },
    avgInvoice:   { $round: [{ $avg: 'i.total' }, 2] },
  },
  orderBy: [{ field: 'totalSpent', direction: 'desc' }],
  limit: 5,
});
```

**Klíčové body:**

- Join + groupBy: nejprve join, pak seskupení spojených řádků
- `customerName` pochází z aliasu `customers` (reprezentativní řádek)
- `$round` obaluje `$avg` pro čistý desetinný výstup
- `orderBy` + `limit` dávají „top 5 zákazníků podle útraty"
- Toto používá `full` materializaci (více zdrojů + groupBy)

</details>

## Shrnutí

- **Joiny + groupBy** kombinují data z více zdrojů a pak agregují — join proběhne první, seskupení druhé
- **Vnořené výrazy** jako `{ $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }] }` počítají odvozené agregáty
- **`where`** filtruje záznamy **před** seskupením — vyloučené záznamy nepřispívají do agregátů
- **`orderBy` + `limit`** na agregovaných pohledech dávají vzor „top N" — seřadí skupiny, pak omezí počet
- Více zdrojů + groupBy používá **`full` materializaci** — zvažte to při plánování výkonu
- Jeden zdroj + groupBy používá **`incremental-aggregate`** pro efektivní reaktivní aktualizace
- Tyto vzory kombinujte pro mocné analytické pohledy: filtrování → join → seskupení → agregace → řazení → omezení

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition`, `join`, `groupBy`, `where`, `orderBy`, `limit`
- [View Compiler](../../reference/view-compiler.md) — Kompilační strategie
- [Operators](../../reference/operators.md) — Agregátní a aritmetické operátory

---

Další: [Omezení záznamů](../08-omezeni/01-omezeni-zaznamu.md)
