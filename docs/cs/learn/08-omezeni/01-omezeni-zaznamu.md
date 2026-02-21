# Omezení záznamů

Business aplikace potřebují validační pravidla: ceny musí být kladné, emaily musí obsahovat `@`, stav musí být jednou z povolených hodnot. Bez deklarativního přístupu jsou tyto kontroly roztroušené po handlerech, duplikované mezi cestami pro insert a update a snadno zapomenutelné. Omezení vám umožní definovat pravidlo **jednou** a vynucovat ho automaticky.

## Co se naučíte

- Co je `ConstraintDefinition` a jak ho definovat
- Jak `validateRecord()` kontroluje záznam proti všem omezením na úrovni záznamu
- Jak `ConstraintViolationError` signalizuje porušení
- Jak `operations` řídí, které mutace spouštějí validaci
- Jak odebrat omezení pomocí `dropConstraint()`

## Koncept

Omezení je **booleovský výraz** připojený k bucketu. Před tím, než mutace (insert, update nebo delete) dorazí do store, záznam validujete proti všem omezením pro daný bucket. Pokud se jakýkoli výraz vyhodnotí na `false`, vyhodí se `ConstraintViolationError` a mutace je zamítnuta.

```text
  Aplikace                          Logic                        Store
      │                             │                            │
      │  insert { price: -5 }       │                            │
      ├────────────────────────────►│                            │
      │                             │  validateRecord()          │
      │                             │  expr: { $gt: ['$price', 0] }
      │                             │  result: false             │
      │  ConstraintViolationError!  │                            │
      │◄────────────────────────────┤                            │
      │                             │                            │
      │  insert { price: 100 }      │                            │
      ├────────────────────────────►│                            │
      │                             │  validateRecord()          │
      │                             │  result: true ✓            │
      │                             │  ───────────────────────►  │
      │                             │                  stored    │
```

Klíčový bod: validace omezení je **na vyžádání** — voláte `validateRecord()` sami (typicky ve vrstvě serverového middleware) před předáním mutace do store.

## ConstraintDefinition

Definice omezení má tato pole:

| Pole | Typ | Povinné | Popis |
|------|-----|---------|-------|
| `name` | `string` | Ano | Unikátní název omezení |
| `on` | `string` | Ano | Cílový bucket |
| `expr` | `Expression` | Ano | Booleovský výraz — musí se vyhodnotit na `true`, aby byl záznam validní |
| `message` | `string` | Ano | Chybová zpráva vrácená při porušení |
| `scope` | `'record' \| 'group'` | Ne | Výchozí: `'record'` |
| `operations` | `('insert' \| 'update' \| 'delete')[]` | Ne | Výchozí: `['insert', 'update']` |

## Definování omezení

Použijte `logic.defineConstraint()` pro registraci omezení:

```typescript
await logic.defineConstraint({
  name: 'positive_price',
  on: 'products',
  expr: { $gt: ['$price', 0] },
  message: 'Price must be positive',
});
```

Výraz `{ $gt: ['$price', 0] }` se vyhodnocuje s kontextem záznamu — `$price` se rozloží na hodnotu pole `price` záznamu. Pokud se vyhodnotí na `false` (nebo falsy hodnotu), omezení je porušeno.

## Validace záznamů

Před každou mutací zavolejte `logic.validateRecord()`:

```typescript
// Toto projde — cena je kladná
logic.validateRecord('products', { id: '1', name: 'Widget', price: 29.99 }, 'insert');

// Toto vyhodí ConstraintViolationError
logic.validateRecord('products', { id: '2', name: 'Free Item', price: -5 }, 'insert');
```

`validateRecord()` je **synchronní** — zkontroluje všechna omezení na úrovni záznamu pro daný bucket a při prvním porušení vyhodí výjimku.

## Zachycení porušení

Importujte `ConstraintViolationError` pro elegantní zpracování porušení:

```typescript
import { ConstraintViolationError } from '@hamicek/noex-logic';

try {
  logic.validateRecord('products', record, 'insert');
  await store.bucket('products').insert(record);
} catch (err) {
  if (err instanceof ConstraintViolationError) {
    console.log(`Constraint "${err.constraintName}" violated: ${err.message}`);
    // → Constraint "positive_price" violated: Price must be positive
  }
}
```

Chyba má dvě užitečné vlastnosti:

| Vlastnost | Typ | Popis |
|-----------|-----|-------|
| `constraintName` | `string` | Název porušeného omezení |
| `message` | `string` | Zpráva `message` z definice omezení |

## Řízení operací

Ve výchozím stavu se omezení aplikují na `insert` a `update`. Můžete to přizpůsobit polem `operations`:

```typescript
// Validovat jen při insertu — aktualizace může nastavit libovolnou hodnotu
await logic.defineConstraint({
  name: 'initial_status',
  on: 'orders',
  expr: { $eq: ['$status', 'draft'] },
  message: 'New orders must start as draft',
  operations: ['insert'],
});

// Validovat i při mazání (např. zabránit smazání zaplacených faktur)
await logic.defineConstraint({
  name: 'no_delete_paid',
  on: 'invoices',
  expr: { $ne: ['$status', 'paid'] },
  message: 'Cannot delete paid invoices',
  operations: ['delete'],
});
```

Pokud `operations` neobsahuje aktuální operaci, omezení se tiše přeskočí.

## Odebrání omezení

Odeberte omezení pomocí `dropConstraint()`:

```typescript
const dropped = await logic.dropConstraint('positive_price');
console.log(dropped); // true (nebo false, pokud neexistovalo)
```

## Výpis a získání omezení

```typescript
// Výpis všech omezení
const all = logic.listConstraints();
console.log(all.map(c => c.name)); // ['positive_price', 'initial_status', ...]

// Získání konkrétního omezení
const c = logic.getConstraint('positive_price');
console.log(c?.expr); // { $gt: ['$price', 0] }
```

## Kompletní příklad: Validace produktů

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'constraints-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:    { type: 'string', required: true },
      name:  { type: 'string', required: true },
      price: { type: 'number', required: true },
      stock: { type: 'number', required: true },
    },
  });

  // Definice omezení
  await logic.defineConstraint({
    name: 'positive_price',
    on: 'products',
    expr: { $gt: ['$price', 0] },
    message: 'Price must be positive',
  });

  await logic.defineConstraint({
    name: 'non_negative_stock',
    on: 'products',
    expr: { $gte: ['$stock', 0] },
    message: 'Stock cannot be negative',
  });

  const products = store.bucket('products');

  // Pomocná funkce: validace a insert
  async function safeInsert(record: Record<string, unknown>) {
    try {
      logic.validateRecord('products', record, 'insert');
      await products.insert(record);
      console.log(`Inserted: ${record.name}`);
    } catch (err) {
      if (err instanceof ConstraintViolationError) {
        console.log(`Rejected "${record.name}": ${err.message}`);
      }
    }
  }

  await safeInsert({ id: '1', name: 'Widget', price: 29.99, stock: 100 });
  // → Inserted: Widget

  await safeInsert({ id: '2', name: 'Gadget', price: -5, stock: 50 });
  // → Rejected "Gadget": Price must be positive

  await safeInsert({ id: '3', name: 'Doohickey', price: 10, stock: -1 });
  // → Rejected "Doohickey": Stock cannot be negative

  // Validace při aktualizaci
  try {
    const updated = { id: '1', name: 'Widget', price: 0, stock: 100 };
    logic.validateRecord('products', updated, 'update');
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      console.log(`Update rejected: ${err.message}`);
      // → Update rejected: Price must be positive
    }
  }

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Definujte dvě omezení na bucketu `employees`:

1. **`valid_salary`** — plat musí být alespoň 0 (povolit nulu pro dobrovolníky)
2. **`valid_email`** — email musí obsahovat znak `@` (použijte `{ $contains: ['$email', '@'] }`)

Pak napište pomocnou funkci, která validuje záznam a vrací buď `{ ok: true }` nebo `{ ok: false, error: string }`.

<details>
<summary>Řešení</summary>

```typescript
await logic.defineConstraint({
  name: 'valid_salary',
  on: 'employees',
  expr: { $gte: ['$salary', 0] },
  message: 'Salary must be at least 0',
});

await logic.defineConstraint({
  name: 'valid_email',
  on: 'employees',
  expr: { $contains: ['$email', '@'] },
  message: 'Email must contain @',
});

function validateEmployee(
  record: Record<string, unknown>,
  operation: 'insert' | 'update' | 'delete',
): { ok: true } | { ok: false; error: string } {
  try {
    logic.validateRecord('employees', record, operation);
    return { ok: true };
  } catch (err) {
    if (err instanceof ConstraintViolationError) {
      return { ok: false, error: err.message };
    }
    throw err;
  }
}
```

**Klíčové body:**

- `$gte` s 0 povoluje nulové hodnoty (na rozdíl od `$gt`)
- `$contains` kontroluje přítomnost podřetězce
- `validateRecord()` je synchronní — není potřeba `await`
- Zachytávejte `ConstraintViolationError` specificky, abyste ho odlišili od jiných chyb

</details>

## Shrnutí

- **Omezení** je booleovský výraz na bucketu — záznamy ho musí splnit před mutací
- **`defineConstraint()`** registruje omezení; **`dropConstraint()`** ho odebere
- **`validateRecord()`** je synchronní a kontroluje všechna omezení na úrovni záznamu pro daný bucket
- **`ConstraintViolationError`** se vyhodí při prvním porušení, s vlastnostmi `constraintName` a `message`
- **`operations`** řídí, které mutace spouštějí validaci (výchozí: `['insert', 'update']`)
- Validace je na vyžádání — volejte ji v aplikační vrstvě před předáním do store

## API Reference

- [Constraints](../../reference/constraints.md) — `ConstraintDefinition`, `ConstraintViolationError`, `validateRecord()`

---

Další: [Skupinová omezení](./02-skupinova-omezeni.md)
