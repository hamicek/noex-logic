# Proč noex-logic?

Každá business aplikace potřebuje vypočítané hodnoty, dotazy napříč kolekcemi a validační pravidla. Většina začíná tím, že je ručně kóduje jako běžné funkce — a to funguje, dokud to nepřestane. Když jsou vzorce rozptýlené po celém kódu, pohledy se sestavují ad-hoc a validace je duplikovaná v každé zapisovací cestě, aplikace se stává křehkou a nekonzistentní.

Deklarativní logická vrstva vám umožňuje vyjádřit *co* počítat, *na co* se dotazovat a *co* validovat — jako JSON výrazové stromy. Systém se postará o *jak*: vyhodnocení, přepočet, materializaci a vynucování.

## Co se naučíte

- Proč ručně psané vypočítané hodnoty selhávají s růstem aplikace
- Jak ad-hoc dotazy napříč buckety vedou k nekonzistenci a boilerplate kódu
- Proč rozptýlená validace způsobuje tiché poškození dat
- Co nabízí `@hamicek/noex-logic` jako alternativu
- Jak se noex-logic porovnává s manuální business logikou

## Problémy

### Vypočítané hodnoty jsou rozptýlené

Představte si fakturační systém, kde každá položka má součet:

```typescript
// V handleru vytváření objednávky
function createLineItem(qty: number, unitPrice: number) {
  const total = qty * unitPrice;
  return { qty, unitPrice, total };
}

// V importním modulu, o měsíce později…
function importLineItems(data: unknown[]) {
  for (const entry of data) {
    const item = entry as any;
    // Ouha: zapomněli jsme vypočítat total
    items.set(item.id, item);
  }
}

// V handleru aktualizace…
function updateQuantity(id: string, newQty: number) {
  const item = items.get(id)!;
  item.qty = newQty;
  // Ouha: zapomněli jsme přepočítat total!
}
```

Vzorec `total = qty * unitPrice` je implicitní ve funkci vytváření, ale chybí všude jinde. Každá zapisovací cesta si musí pamatovat přepočet — nebo, což je pravděpodobnější, na to zapomene.

### Dotazy napříč buckety jsou ad-hoc

Nyní dashboard potřebuje „faktury se jmény zákazníků." Data jsou ve dvou bucketech — `invoices` a `customers` — takže napíšete join ručně:

```typescript
async function getInvoicesWithCustomers() {
  const invoices = await invoiceBucket.all();
  const customers = await customerBucket.all();

  const customerMap = new Map(customers.map((c) => [c.id, c]));

  return invoices.map((inv) => ({
    invoiceId: inv.id,
    customerName: customerMap.get(inv.customerId)?.name ?? 'Unknown',
    total: inv.total,
    status: inv.status,
  }));
}
```

Toto funguje, ale:
- Logika joinu je ručně psaná a nelze ji znovu použít
- Není způsob, jak se přihlásit k odběru změn — musíte pollovat
- Pokud potřebujete jiný pohled (např. „nezaplacené faktury podle zákazníka"), píšete další funkci
- Filtrování, řazení a seskupování přidávají pokaždé další boilerplate

### Validace je duplikovaná nebo chybí

Systém vyžaduje, aby žádný zákazník neměl více než 5 nezaplacených faktur. Toto pravidlo žije v controlleru:

```typescript
async function createInvoice(customerId: string) {
  const unpaid = await invoiceBucket.where({
    customerId,
    status: 'unpaid',
  });

  if (unpaid.length >= 5) {
    throw new Error('Customer has too many unpaid invoices');
  }

  // Vytvořit fakturu…
}
```

Ale endpoint hromadného importu o tomto pravidle neví. Ani administrátorský nástroj. Omezení je implicitní — nikde zdokumentované, vynucované pouze v jedné code path.

### Důsledky

| Problém | Dopad |
|---------|-------|
| Rozptýlené vzorce | Vypočítané hodnoty zastarávají, když zapisovací cesty vynechají přepočet |
| Ad-hoc dotazy | Každý pohled je jednorázová funkce — žádné znovupoužití, žádná reaktivita |
| Duplikovaná validace | Některé zapisovací cesty vynucují pravidla, jiné ne — nekonzistentní data |
| Žádná reaktivita | Změny se nepropagují — UI polluje nebo zastarává |
| Těsná vazba | Business logika je promíchaná s aplikačním kódem — obtížné testování |

## Řešení: Deklarativní JSON výrazy

`@hamicek/noex-logic` nahrazuje rozptýlené vzorce, ad-hoc dotazy a duplikovanou validaci deklarativním systémem, kde je vše vyjádřeno jako JSON výrazové stromy.

```text
┌──────────────────────────────────────────────────────────────┐
│                         LOGIC LAYER                           │
│                                                               │
│   ┌────────────────────────────────────────────────────────┐ │
│   │              Expression Evaluator                       │ │
│   │   { $multiply: ['$qty', '$unitPrice'] }                 │ │
│   │   { $gt: ['$age', 18] }                                 │ │
│   │   { $concat: ['$firstName', ' ', '$lastName'] }         │ │
│   └────────────────────────────────────────────────────────┘ │
│          │                │                │                  │
│          ▼                ▼                ▼                  │
│   ┌────────────┐  ┌─────────────┐  ┌──────────────┐         │
│   │  Computed   │  │   Derived   │  │  Integrity   │         │
│   │  Fields     │  │   Views     │  │  Constraints │         │
│   │            │  │             │  │              │         │
│   │  auto-     │  │  cross-     │  │  declarative │         │
│   │  recompute │  │  bucket     │  │  validation  │         │
│   │  on change │  │  queries    │  │  on mutate   │         │
│   └────────────┘  └─────────────┘  └──────────────┘         │
│          │                │                │                  │
│          └────────────────┼────────────────┘                  │
│                           ▼                                   │
│                    ┌─────────────┐                            │
│                    │  noex-store │                            │
│                    │  (buckets)  │                            │
│                    └─────────────┘                            │
└──────────────────────────────────────────────────────────────┘
```

Zde je fakturační systém přepsaný s noex-logic:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

const store = await Store.start();
const logic = await Logic.start({ store });

// Definice bucketů
await store.defineBucket('customers', {
  key: 'id',
  schema: {
    id:   { type: 'string', required: true },
    name: { type: 'string', required: true },
  },
});

await store.defineBucket('invoices', {
  key: 'id',
  schema: {
    id:         { type: 'string', required: true },
    customerId: { type: 'string', required: true },
    qty:        { type: 'number', required: true },
    unitPrice:  { type: 'number', required: true },
    status:     { type: 'string', default: 'unpaid' },
  },
});

// 1. Vypočítaná položka — total je vždy qty * unitPrice
await logic.defineComputed('invoices', {
  total: {
    depends: ['qty', 'unitPrice'],
    expr: { $multiply: ['$qty', '$unitPrice'] },
  },
});

// 2. Odvozený pohled — faktury se jmény zákazníků
await logic.defineView({
  name: 'invoicesWithCustomer',
  from: { i: 'invoices', c: 'customers' },
  join: { 'i.customerId': 'c.id' },
  select: {
    invoiceId: 'i.id',
    customerName: 'c.name',
    total: 'i.total',
    status: 'i.status',
  },
  reactive: true,
});

// 3. Omezení — max 5 nezaplacených faktur na zákazníka
await logic.defineConstraint({
  name: 'maxUnpaidPerCustomer',
  on: 'invoices',
  expr: { $lte: [{ $count: '*' }, 5] },
  message: 'Customer cannot have more than 5 unpaid invoices',
  scope: 'group',
  groupBy: 'customerId',
  operations: ['insert'],
});

// Vložení dat — total se vypočítá automaticky
await store.bucket('customers').insert({ id: 'c1', name: 'Acme Corp' });
await store.bucket('invoices').insert({
  id: 'inv1',
  customerId: 'c1',
  qty: 10,
  unitPrice: 100,
});

await logic.settle();

// Dotaz na pohled — žádné ručně psané joiny
const results = logic.queryView('invoicesWithCustomer');
console.log(results);
// [{ invoiceId: 'inv1', customerName: 'Acme Corp', total: 1000, status: 'unpaid' }]

await logic.destroy();
await store.stop();
```

Každý vzorec, každý pohled a každé omezení je **deklarováno jednou** — jako JSON výrazový strom. Systém se stará o přepočet, materializaci a vynucování. Žádná zapisovací cesta to nemůže obejít.

## Manuální kód vs noex-logic

| Dimenze | Manuální kód | `@hamicek/noex-logic` |
|---------|-------------|----------------------|
| **Vypočítané hodnoty** | Ručně kódované v každé zapisovací cestě | Deklarovány jednou, automatický přepočet při změně |
| **Dotazy napříč buckety** | Jednorázové funkce s manuálními joiny | Deklarativní pohledy s join, filter, group, sort |
| **Validace** | Rozptýlené `if` kontroly v controllerech | Omezení vyhodnocovaná při každé mutaci |
| **Reaktivita** | Polling nebo manuální refresh | Odběr pohledů — callbacky se spouští při změně |
| **Konzistence** | Závisí na disciplíně vývojáře | Garantováno systémem |
| **Testovatelnost** | Logika promíchaná s aplikačním kódem | Výrazy jsou čistá data — snadné testování v izolaci |
| **Znovupoužití** | Copy-paste vzorců mezi handlery | Definujte jednou, používejte všude |

## Inspirace

noex-logic čerpá z několika ověřených přístupů:

- **PC Fand** (český databázový systém) — vypočítané položky jako deklarativní vzorce připojené k záznamům
- **Datalog / SQL Views** — odvozené pohledy jako deklarativní dotazy nad více tabulkami
- **MongoDB Aggregation Pipeline** — výrazové operátory jako JSON objekty (`$add`, `$multiply`, `$cond`)
- **Reaktivní systémy** — automatické přehodnocení při změně zdrojových dat

Klíčový poznatek: business logika jsou **data**, nikoli kód. Když jsou vzorce, dotazy a omezení reprezentovány jako JSON stromy, mohou být validovány, ukládány, přenášeny a vyhodnocovány jednotným způsobem.

## Cvičení

Níže je manuální business logika pro produktový katalog. Identifikujte všechny problémy a popište, jak byste každý z nich vyřešili pomocí konceptů noex-logic (prostý text, ne kód).

```typescript
const products = new Map<string, {
  id: string;
  name: string;
  costPrice: number;
  marginPercent: number;
  sellingPrice: number;
}>();

function addProduct(id: string, name: string, costPrice: number, marginPercent: number) {
  const sellingPrice = costPrice * (1 + marginPercent / 100);
  products.set(id, { id, name, costPrice, marginPercent, sellingPrice });
}

function updateCost(id: string, newCost: number) {
  const p = products.get(id)!;
  p.costPrice = newCost;
  // Forgot to recompute sellingPrice!
}

function getExpensiveProducts(minPrice: number) {
  const result = [];
  for (const p of products.values()) {
    if (p.sellingPrice > minPrice) {
      result.push(p);
    }
  }
  return result;
}
```

<details>
<summary>Řešení</summary>

**Problém 1: `sellingPrice` zastarává při aktualizaci `costPrice`**
- Řešení: Definujte `sellingPrice` jako vypočítanou položku s `depends: ['costPrice', 'marginPercent']` a `expr: { $multiply: ['$costPrice', { $add: [1, { $divide: ['$marginPercent', 100] }] }] }`. Systém ji automaticky přepočítá kdykoli se změní některá závislost.

**Problém 2: Vzorec je implicitní — pouze v `addProduct`**
- Řešení: S definicí vypočítané položky je vzorec deklarován jednou a aplikován na každé vložení a aktualizaci. Žádná zapisovací cesta ho nemůže obejít.

**Problém 3: `getExpensiveProducts` je jednorázová funkce — žádná reaktivita**
- Řešení: Definujte odvozený pohled s `where` filtrem: `{ 'p.sellingPrice': { $gt: [minPrice] } }`. Označte ho `reactive: true` a přihlaste se k odběru — callback se spustí kdykoli se změní odpovídající produkty.

**Problém 4: Žádná validace — `costPrice` může být záporná, `marginPercent` může být 1000 %**
- Řešení: Definujte omezení: `{ name: 'positiveCost', on: 'products', expr: { $gt: ['$costPrice', 0] }, message: 'Cost must be positive' }` a podobné pro rozsah marginPercent.

**Problém 5: Přímá mutace — `p.costPrice = newCost` obchází jakékoli kontroly**
- Řešení: Použijte `store.bucket('products').update(id, { costPrice: newCost })`. Store validuje mutaci, noex-logic přepočítá `sellingPrice` a omezení se zkontrolují — vše automaticky.

</details>

## Shrnutí

- Ručně psaná business logika (vypočítané hodnoty, dotazy, validace) selhává s růstem aplikace — vzorce zastarávají, pohledy jsou ad-hoc a validace je nekonzistentní
- `@hamicek/noex-logic` poskytuje deklarativní alternativu: **vypočítané položky** pro automatický výpočet hodnot, **odvozené pohledy** pro dotazy napříč buckety a **integritní omezení** pro validaci
- Vše je vyjádřeno jako JSON výrazové stromy — žádný `eval`, žádné parsování řetězců, jen strukturovaná data
- Systém se stará o přepočet, materializaci, reaktivitu a vynucování
- Business logika se stává daty: uložitelná, přenositelná, validovatelná a testovatelná v izolaci

## API Reference

- [Reference Index](../../reference/index.md) — přehled všech referenčních dokumentů

---

Další: [Klíčové koncepty](./02-klicove-koncepty.md)
