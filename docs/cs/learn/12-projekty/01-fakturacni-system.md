# Projekt: Fakturační systém

Vybudujte kompletní fakturační systém s vypočítanými součty řádkových položek, celkovými částkami faktur s daní, pohledy napříč buckety pro reporty, validačními pravidly a reaktivním dashboardem — to vše pomocí deklarativního přístupu noex-logic.

## Co budete budovat

- **Buckety:** `customers`, `products`, `invoices`, `invoice_items`
- **Vypočítané položky:** `itemTotal` (qty * unitPrice), `invoiceTotal`, `invoiceTax`
- **Pohledy:** `invoicesWithCustomer`, `unpaidInvoices`, `monthlySummary`
- **Integritní omezení:** `positiveQuantity`, `maxUnpaidPerCustomer`
- **Reaktivní dashboard** s živými součty

## Datový model

```text
  customers                    products
  ┌────────────────┐           ┌────────────────┐
  │ id             │           │ id             │
  │ name           │           │ name           │
  │ email          │           │ unitPrice      │
  └───────┬────────┘           └───────┬────────┘
          │                            │
          │ customerId                 │ productId
          │                            │
  invoices▼                    invoice_items▼
  ┌────────────────┐           ┌────────────────┐
  │ id             │           │ id             │
  │ customerId     │           │ invoiceId      │
  │ status         │           │ productId      │
  │ issuedAt       │           │ qty            │
  │ ── computed ── │           │ unitPrice      │
  │ total          │           │ ── computed ── │
  │ tax            │           │ itemTotal      │
  └────────────────┘           └────────────────┘
```

## Krok 1: Nastavení

```typescript
import { Store } from '@hamicek/noex-store';
import { MemoryAdapter } from '@hamicek/noex';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'invoicing' });
  const adapter = new MemoryAdapter();
  const logic = await Logic.start({ store, persistence: adapter });

  // Definice bucketů
  await store.defineBucket('customers', {
    key: 'id',
    schema: {
      id:    { type: 'string', required: true },
      name:  { type: 'string', required: true },
      email: { type: 'string', required: true },
    },
  });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      name:      { type: 'string', required: true },
      unitPrice: { type: 'number', required: true },
    },
  });

  await store.defineBucket('invoices', {
    key: 'id',
    schema: {
      id:         { type: 'string', required: true },
      customerId: { type: 'string', required: true },
      status:     { type: 'string', required: true },
      issuedAt:   { type: 'string', required: true },
    },
  });

  await store.defineBucket('invoice_items', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      invoiceId: { type: 'string', required: true },
      productId: { type: 'string', required: true },
      qty:       { type: 'number', required: true },
      unitPrice: { type: 'number', required: true },
    },
  });
```

## Krok 2: Vypočítané položky

```typescript
  // Součet řádkové položky
  await logic.defineComputed('invoice_items', {
    itemTotal: {
      depends: ['qty', 'unitPrice'],
      expr: { $multiply: ['$qty', '$unitPrice'] },
    },
  });
```

Poznámka: Výpočet `invoiceTotal` a `invoiceTax` jako vypočítaných položek na bucketu `invoices` by vyžadoval agregaci napříč buckety, což vypočítané položky nepodporují (vidí pouze aktuální záznam). Místo toho použijeme **odvozený pohled** pro souhrn faktury.

## Krok 3: Integritní omezení

```typescript
  // Množství musí být kladné
  await logic.defineConstraint({
    name: 'positiveQuantity',
    on: 'invoice_items',
    expr: { $gt: ['$qty', 0] },
    message: 'Quantity must be positive',
  });

  // Jednotková cena nesmí být záporná
  await logic.defineConstraint({
    name: 'positiveUnitPrice',
    on: 'invoice_items',
    expr: { $gte: ['$unitPrice', 0] },
    message: 'Unit price cannot be negative',
  });

  // Maximálně 5 nezaplacených faktur na zákazníka (skupinové omezení)
  await logic.defineConstraint({
    name: 'maxUnpaidPerCustomer',
    on: 'invoices',
    scope: 'group',
    groupBy: 'customerId',
    expr: { $lte: [{ $count: '*' }, 5] },
    message: 'Customer cannot have more than 5 unpaid invoices',
    operations: ['insert'],
  });
```

## Krok 4: Odvozené pohledy

```typescript
  // Faktury se jménem zákazníka
  await logic.defineView({
    name: 'invoicesWithCustomer',
    from: { i: 'invoices', c: 'customers' },
    join: { 'i.customerId': 'c.id' },
    select: {
      invoiceId: 'i.id',
      customer:  'c.name',
      email:     'c.email',
      status:    'i.status',
      issuedAt:  'i.issuedAt',
    },
    reactive: true,
  });

  // Nezaplacené faktury
  await logic.defineView({
    name: 'unpaidInvoices',
    from: { i: 'invoices', c: 'customers' },
    join: { 'i.customerId': 'c.id' },
    where: { 'i.status': 'unpaid' },
    select: {
      invoiceId: 'i.id',
      customer:  'c.name',
      status:    'i.status',
      issuedAt:  'i.issuedAt',
    },
    reactive: true,
  });

  // Měsíční souhrn — celkové položky a příjmy za měsíc
  await logic.defineView({
    name: 'monthlySummary',
    from: { i: 'invoices' },
    groupBy: 'i.issuedAt',
    select: {
      month:        'i.issuedAt',
      invoiceCount: { $count: '*' },
    },
    reactive: true,
  });
```

## Krok 5: Naplnění dat a použití

```typescript
  // Naplnění zákazníků
  const customers = store.bucket('customers');
  await customers.insert({ id: 'c1', name: 'Acme Corp', email: 'billing@acme.com' });
  await customers.insert({ id: 'c2', name: 'Globex', email: 'accounts@globex.com' });

  // Naplnění produktů
  const products = store.bucket('products');
  await products.insert({ id: 'p1', name: 'Widget', unitPrice: 29.99 });
  await products.insert({ id: 'p2', name: 'Gadget', unitPrice: 49.99 });

  // Vytvoření faktury
  const invoices = store.bucket('invoices');
  const items = store.bucket('invoice_items');

  const invoiceRecord = {
    id: 'inv-001',
    customerId: 'c1',
    status: 'unpaid',
    issuedAt: '2024-01',
  };

  // Validace skupinového omezení před vložením
  await logic.validateGroup('invoices', invoiceRecord, 'insert');
  await invoices.insert(invoiceRecord);

  // Přidání řádkových položek (validace před každou)
  const item1 = { id: 'li-001', invoiceId: 'inv-001', productId: 'p1', qty: 10, unitPrice: 29.99 };
  logic.validateRecord('invoice_items', item1, 'insert');
  await items.insert(item1);

  const item2 = { id: 'li-002', invoiceId: 'inv-001', productId: 'p2', qty: 5, unitPrice: 49.99 };
  logic.validateRecord('invoice_items', item2, 'insert');
  await items.insert(item2);

  await logic.settle();

  // Kontrola vypočítaných položek
  const li1 = await items.get('li-001');
  console.log(`Součet řádkové položky 1: ${li1.itemTotal}`);
  // → Součet řádkové položky 1: 299.9

  const li2 = await items.get('li-002');
  console.log(`Součet řádkové položky 2: ${li2.itemTotal}`);
  // → Součet řádkové položky 2: 249.95

  // Dotazování pohledů
  console.log('Nezaplacené faktury:', logic.queryView('unpaidInvoices'));
  // → [{ invoiceId: 'inv-001', customer: 'Acme Corp', status: 'unpaid', issuedAt: '2024-01' }]

  console.log('Měsíční souhrn:', logic.queryView('monthlySummary'));
  // → [{ month: '2024-01', invoiceCount: 1 }]
```

## Krok 6: Reaktivní dashboard

```typescript
  // Odběr nezaplacených faktur — živé aktualizace
  const unsubscribe = logic.subscribeView('unpaidInvoices', (data) => {
    console.log(`[Dashboard] ${data.length} nezaplacená(é) faktura(y)`);
  });

  // Označení faktury jako zaplacené — dashboard se aktualizuje
  await invoices.update('inv-001', {
    id: 'inv-001',
    customerId: 'c1',
    status: 'paid',
    issuedAt: '2024-01',
  });
  await logic.settle();
  // → [Dashboard] 0 nezaplacená(é) faktura(y)

  // Porušení integritního omezení
  try {
    logic.validateRecord('invoice_items', {
      id: 'li-bad', invoiceId: 'inv-001', productId: 'p1', qty: -3, unitPrice: 29.99,
    }, 'insert');
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      console.log(`Zamítnuto: ${err.message}`);
      // → Zamítnuto: Quantity must be positive
    }
  }

  unsubscribe();
  await logic.destroy();
  await store.stop();
}

main();
```

## Souhrn architektury

```text
  invoice_items ──► computed: itemTotal
       │
       └──────────► view: monthlySummary (groupBy month)

  invoices + customers ──► view: invoicesWithCustomer (join)
                      └──► view: unpaidInvoices (join + where)

  Integritní omezení:
    invoice_items ──► positiveQuantity (scope záznamu)
    invoice_items ──► positiveUnitPrice (scope záznamu)
    invoices ──────► maxUnpaidPerCustomer (scope skupiny)
```

## Cvičení

Rozšiřte fakturační systém o:

1. Vypočítanou položku `discountedPrice` na `invoice_items`: pokud `qty >= 10`, aplikujte 10% slevu na `itemTotal`, jinak ponechte beze změny
2. Pohled `highValueItems` zobrazující položky, kde `itemTotal > 200`

<details>
<summary>Řešení</summary>

```typescript
// 1. Zlevněná cena (závisí na qty a itemTotal)
await logic.defineComputed('invoice_items', {
  itemTotal: {
    depends: ['qty', 'unitPrice'],
    expr: { $multiply: ['$qty', '$unitPrice'] },
  },
  discountedPrice: {
    depends: ['qty', 'itemTotal'],
    expr: {
      $cond: [
        { $gte: ['$qty', 10] },
        { $multiply: ['$itemTotal', 0.9] },
        '$itemTotal',
      ],
    },
  },
});

// 2. Pohled položek vysoké hodnoty
await logic.defineView({
  name: 'highValueItems',
  from: { li: 'invoice_items' },
  where: { 'li.itemTotal': { $gt: 200 } },
  select: {
    id:        'li.id',
    invoiceId: 'li.invoiceId',
    itemTotal: 'li.itemTotal',
    discountedPrice: 'li.discountedPrice',
  },
  reactive: true,
});
```

**Klíčové body:**

- `discountedPrice` závisí na `itemTotal`, což je také vypočítaná položka — topologické řazení zajistí, že se `itemTotal` vypočítá jako první
- `$cond` přijímá tři argumenty: `[podmínka, pokudTrue, pokudFalse]`
- Pohled používá `li.itemTotal` (původní, nezlevněný součet) pro filtrování

</details>

## Shrnutí

- **Vypočítané položky** automatizují výpočty na úrovni záznamu (součty řádků, slevy)
- **Odvozené pohledy** s joiny poskytují reporty napříč buckety (faktury + zákazníci)
- **Skupinová integritní omezení** vynucují business pravidla napříč souvisejícími záznamy (max nezaplacených na zákazníka)
- **Reaktivní pohledy** pohání živé dashboardy — přihlaste se k odběru jednou, dostávejte automatické aktualizace
- **Persistence** zajišťuje, že definice přežijí restart
- Validujte před mutací: `validateRecord()` pro scope záznamu, `validateGroup()` pro scope skupiny

---

Další: [Analytický dashboard](./02-analyticky-dashboard.md)
