# Skupinová omezení

Omezení záznamů validují vždy jeden záznam. Některá pravidla ale překračují hranice jednotlivých záznamů: „zákazník může mít maximálně 5 nezaplacených faktur", „celkové debety se musí rovnat celkovým kreditům pro danou referenci transakce", „maximálně 3 aktivní úkoly na uživatele". To jsou **skupinová omezení** — agregují záznamy podle pole a validují skupinu jako celek.

## Co se naučíte

- Jak se skupinová omezení liší od omezení na úrovni záznamu
- Jak `groupBy` rozděluje záznamy pro validaci
- Jak agregátní operátory (`$count`, `$sum` atd.) fungují ve skupinových výrazech
- Jak `validateGroup()` načítá a sestavuje skupinu
- Jak insert, update a delete ovlivňují členství ve skupině

## Omezení na úrovni záznamu vs. skupiny

| Aspekt | Úroveň záznamu | Úroveň skupiny |
|--------|----------------|-----------------|
| **Vyhodnocuje** | Jeden záznam | Všechny záznamy sdílející hodnotu `groupBy` |
| **Kontext výrazu** | `$field` → pole záznamu | Agregátní operátory (`$count`, `$sum` atd.) nad skupinou |
| **Metoda validace** | `validateRecord()` (sync) | `validateGroup()` (async) |
| **Použití** | Pravidla na úrovni polí | Business pravidla napříč záznamy |

```text
Úroveň záznamu:                     Úroveň skupiny:
┌──────────────┐                    ┌──────────────┐
│ Record       │                    │ Group        │
│ price: 100   │──► $price > 0?    │ customer: A  │
└──────────────┘    ✓               │ ┌──────────┐ │
                                    │ │ inv #1   │ │
                                    │ │ inv #2   │ │──► count ≤ 5?
                                    │ │ inv #3   │ │    ✓
                                    │ └──────────┘ │
                                    └──────────────┘
```

## Definování skupinového omezení

Skupinové omezení vyžaduje `scope: 'group'` a pole `groupBy`:

```typescript
await logic.defineConstraint({
  name: 'max_unpaid_per_customer',
  on: 'invoices',
  scope: 'group',
  groupBy: 'customerId',
  expr: { $lte: [{ $count: '*' }, 5] },
  message: 'A customer can have at most 5 unpaid invoices',
});
```

Při validaci systém:

1. Načte všechny záznamy z bucketu `invoices`
2. Vyfiltruje ty se stejným `customerId` jako validovaný záznam
3. Sestaví skupinu (včetně nového/aktualizovaného záznamu)
4. Vyhodnotí výraz — agregátní operátory jako `{ $count: '*' }` počítají přes skupinu
5. Pokud výraz vrátí `false`, omezení je porušeno

## Kontextové proměnné

Uvnitř výrazu ve skupinovém omezení jsou k dispozici tyto operátory:

| Operátor | Syntaxe | Popis |
|----------|---------|-------|
| `$count` | `{ $count: '*' }` | Počet záznamů ve skupině |
| `$sum` | `{ $sum: 'field' }` | Součet pole přes skupinu |
| `$avg` | `{ $avg: 'field' }` | Průměr pole přes skupinu |
| `$min` | `{ $min: 'field' }` | Minimální hodnota pole |
| `$max` | `{ $max: 'field' }` | Maximální hodnota pole |

Tyto agregátní operátory pracují nad skupinou záznamů sesbíranou podle pole `groupBy`:

```typescript
// Součet debetů se musí rovnat součtu kreditů pro transakci
expr: {
  $eq: [
    { $sum: 'debit' },
    { $sum: 'credit' },
  ],
}
```

Zde `{ $sum: 'debit' }` sčítá pole `debit` přes všechny záznamy ve skupině.

## Validace skupin

Použijte `validateGroup()` — je **asynchronní**, protože potřebuje načíst existující záznamy ze store:

```typescript
const newInvoice = { id: 'inv-6', customerId: 'c1', total: 100, status: 'unpaid' };

try {
  await logic.validateGroup('invoices', newInvoice, 'insert');
  await store.bucket('invoices').insert(newInvoice);
} catch (err) {
  if (err instanceof ConstraintViolationError) {
    console.log(err.message);
    // → A customer can have at most 5 unpaid invoices
  }
}
```

### Jak se sestavuje skupina

Skupina zahrnuje **to, jak by data vypadala po mutaci**:

| Operace | Složení skupiny |
|---------|-----------------|
| **Insert** | Existující záznamy skupiny + nový záznam |
| **Update** | Existující záznamy skupiny s aktualizovaným záznamem **nahrazujícím** starou verzi |
| **Delete** | Existující záznamy skupiny **bez** smazaného záznamu |

To znamená, že omezení validuje **budoucí stav**, ne aktuální stav.

## Kompletní příklad: Vyrovnaná účetní kniha

Systém podvojného účetnictví, kde se debety musí rovnat kreditům pro danou referenci transakce:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'group-constraints-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('ledger', {
    key: 'id',
    schema: {
      id:    { type: 'string', required: true },
      txRef: { type: 'string', required: true },
      debit: { type: 'number', required: true },
      credit:{ type: 'number', required: true },
    },
  });

  // Debety se musí rovnat kreditům pro transakci
  await logic.defineConstraint({
    name: 'balanced_transaction',
    on: 'ledger',
    scope: 'group',
    groupBy: 'txRef',
    expr: {
      $eq: [
        { $sum: 'debit' },
        { $sum: 'credit' },
      ],
    },
    message: 'Total debits must equal total credits per transaction',
  });

  const ledger = store.bucket('ledger');

  // Vložení debetní strany — skupina je nevyrovnaná (100 vs 0)
  try {
    await logic.validateGroup(
      'ledger',
      { id: 'e1', txRef: 'TX001', debit: 100, credit: 0 },
      'insert',
    );
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      console.log('First entry rejected (expected):');
      console.log(`  ${err.message}`);
    }
  }

  // Vložení obou stran najednou — vyrovnáno (100 debet + 100 kredit)
  // Nejprve vložíme bez validace (bootstrapping), pak validujeme druhou stranu
  await ledger.insert({ id: 'e1', txRef: 'TX001', debit: 100, credit: 0 });
  await logic.validateGroup(
    'ledger',
    { id: 'e2', txRef: 'TX001', debit: 0, credit: 100 },
    'insert',
  );
  await ledger.insert({ id: 'e2', txRef: 'TX001', debit: 0, credit: 100 });
  console.log('Balanced transaction TX001 created ✓');

  // Pokus o přidání nevyrovnaného záznamu do TX001
  try {
    await logic.validateGroup(
      'ledger',
      { id: 'e3', txRef: 'TX001', debit: 50, credit: 0 },
      'insert',
    );
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      console.log(`Adding unbalanced entry rejected: ${err.message}`);
    }
  }

  await logic.destroy();
  await store.stop();
}

main();
```

## Kombinace omezení na úrovni záznamu a skupiny

Na stejném bucketu můžete mít jak omezení na úrovni záznamu, tak na úrovni skupiny. Zavolejte obě metody validace:

```typescript
// Úroveň záznamu: validace jednotlivých polí
await logic.defineConstraint({
  name: 'positive_amount',
  on: 'invoices',
  expr: { $gt: ['$total', 0] },
  message: 'Invoice total must be positive',
});

// Úroveň skupiny: business pravidlo napříč záznamy
await logic.defineConstraint({
  name: 'max_unpaid',
  on: 'invoices',
  scope: 'group',
  groupBy: 'customerId',
  expr: { $lte: [{ $count: '*' }, 5] },
  message: 'Max 5 invoices per customer',
});

// Validace obou před insertem
function validateInvoice(record: Record<string, unknown>) {
  logic.validateRecord('invoices', record, 'insert');       // sync
  return logic.validateGroup('invoices', record, 'insert');  // async
}
```

## Cvičení

Definujte skupinové omezení na bucketu `tasks`, které zajistí, že žádný uživatel nemá více než 3 úkoly se `status: 'active'`. Omezení by mělo:

1. Seskupovat podle `assigneeId`
2. Kontrolovat, že `{ $count: '*' }` je nejvýše 3
3. Aplikovat se pouze na operace `insert` a `update`

Nápověda: omezení nefiltruje podle statusu — aplikační vrstva by předfiltrovala nebo byste se spoléhali na počítání všech úkolů ve skupině. Pro počítání s ohledem na status byste toto zkombinovali s pohledem (popsáno v pozdějších kapitolách).

<details>
<summary>Řešení</summary>

```typescript
await logic.defineConstraint({
  name: 'max_active_tasks',
  on: 'tasks',
  scope: 'group',
  groupBy: 'assigneeId',
  expr: { $lte: [{ $count: '*' }, 3] },
  message: 'A user can have at most 3 tasks',
  operations: ['insert', 'update'],
});

// Validace před insertem
const task = { id: 't4', assigneeId: 'user1', title: 'New task', status: 'active' };
try {
  await logic.validateGroup('tasks', task, 'insert');
  await store.bucket('tasks').insert(task);
} catch (err) {
  if (err instanceof ConstraintViolationError) {
    console.log(err.message); // A user can have at most 3 tasks
  }
}
```

**Klíčové body:**

- `scope: 'group'` + `groupBy: 'assigneeId'` seskupí všechny úkoly podle přiřazeného uživatele
- `{ $count: '*' }` počítá záznamy ve skupině, včetně nového záznamu
- `operations: ['insert', 'update']` je výchozí hodnota, ale explicitní uvedení zlepšuje čitelnost
- Skupinová omezení počítají **všechny** záznamy ve skupině — pro počítání s ohledem na status byste použili jiný přístup

</details>

## Shrnutí

- **Skupinová omezení** validují napříč více záznamy sdílejícími hodnotu pole `groupBy`
- Definujte je s `scope: 'group'` a `groupBy: 'fieldName'`
- **Agregátní operátory** (`{ $count: '*' }`, `{ $sum: 'field' }` atd.) počítají přes skupinu
- **`validateGroup()`** je asynchronní — načítá existující záznamy ze store
- Skupina reflektuje **budoucí stav**: inserty přidávají, updaty nahrazují, delety odebírají
- Kombinujte omezení na úrovni záznamu a skupiny na stejném bucketu pro komplexní validaci

## API Reference

- [Constraints](../../reference/constraints.md) — `ConstraintDefinition`, `validateGroup()`, kontextové proměnné skupin

---

Další: [Vzory omezení](./03-vzory-omezeni.md)
