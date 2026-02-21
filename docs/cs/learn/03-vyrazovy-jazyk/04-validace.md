# Validace

Před vyhodnocením výrazu — zvláště takového, který pochází od uživatele přes UI nebo API — byste ho měli zvalidovat. Metoda `validateExpression()` kontroluje, že strom výrazu je správně strukturovaný, operátory jsou známé, argumenty mají správný tvar a hloubka vnoření je v limitech. Tato kapitola pokrývá, jak ji používat.

## Co se naučíte

- Jak `validateExpression()` funguje a co kontroluje
- Rozhraní `ValidationResult`: `valid`, `errors` a `referencedFields`
- Běžné validační chyby a jak je opravit
- Jak použít `referencedFields` k ověření závislostí
- Vzor pro bezpečné zpracování uživatelem dodaných výrazů

## Proč validovat?

Výrazy jsou JSON objekty. Mohou pocházet z:

- **Vašeho kódu** — relativně bezpečné, ale překlepy se stávají
- **Konfiguračního souboru** — může obsahovat chyby
- **Uživatelského vstupu** — může být cokoli

Bez validace způsobí chybně vytvořený výraz runtime chybu při vyhodnocování. Validace tyto problémy zachytí předem:

```text
  User input  →  validateExpression()  →  valid? → evaluate
                                            │
                                           invalid → show errors to user
```

## Použití validateExpression()

Zavolejte `logic.validateExpression()` s výrazem:

```typescript
const result = logic.validateExpression({
  $add: ['$price', '$tax'],
});

console.log(result.valid);            // true
console.log(result.errors);           // []
console.log(result.referencedFields); // Set { 'price', 'tax' }
```

## ValidationResult

Návratová hodnota má tři pole:

```typescript
interface ValidationResult {
  valid: boolean;
  errors: string[];
  referencedFields: Set<string>;
}
```

| Pole | Typ | Popis |
|------|-----|-------|
| `valid` | `boolean` | `true` pokud výraz nemá žádné chyby |
| `errors` | `string[]` | Seznam chybových zpráv (prázdný když je validní) |
| `referencedFields` | `Set<string>` | Všechny názvy polí referencovaných přes `$` (bez prefixu `$`) |

## Co se kontroluje

### 1. Známé operátory

Neznámé operátory jsou označeny:

```typescript
const r = logic.validateExpression({ $foobar: 42 });
// r.valid → false
// r.errors → ['Unknown operator: $foobar']
```

### 2. Tvar argumentů

Každý operátor očekává specifický tvar argumentů:

```typescript
// $add očekává [a, b], ne jedinou hodnotu
const r = logic.validateExpression({ $add: 'not-an-array' });
// r.errors → ['$add: expected an array of 2 elements']

// $abs očekává jedinou hodnotu, ne pole
const r2 = logic.validateExpression({ $abs: [1, 2, 3] });
// r2.errors → ['$abs: expected a single expression, got an array']

// $between očekává [value, min, max] — 3 elementy
const r3 = logic.validateExpression({ $between: [1, 2] });
// r3.errors → ['$between: expected an array of 3 elements']
```

### 3. Jediný operátorový klíč

Objekt výrazu musí mít přesně jeden `$`-prefixovaný klíč:

```typescript
// Dva operátory v jednom objektu
const r = logic.validateExpression({ $add: [1, 2], $multiply: [3, 4] });
// r.errors → ['Expression must have exactly one operator key, got: $add, $multiply']
```

### 4. Žádné neoperátorové klíče

Klíče objektu bez `$` nejsou povoleny:

```typescript
const r = logic.validateExpression({ $add: [1, 2], label: 'sum' });
// r.errors → ['Unexpected non-operator keys in expression: label']
```

### 5. Prázdné reference polí

Holá `'$'` (znak dolaru bez ničeho za ním) je neplatná:

```typescript
const r = logic.validateExpression('$');
// r.errors → ['Empty field reference "$"']
```

### 6. Hloubka vnoření

Výrazy vnořené více než 50 úrovní hluboko jsou odmítnuty (konfigurovatelné):

```typescript
// Sestavení hluboce vnořeného výrazu
let expr: any = 1;
for (let i = 0; i < 55; i++) {
  expr = { $abs: expr };
}

const r = logic.validateExpression(expr);
// r.errors → ['Maximum nesting depth (50) exceeded']
```

## Množina referencedFields

`referencedFields` shromažďuje všechna jména polí, ze kterých výraz čte. To je užitečné pro:

- **Sledování závislostí**: zajištění, že pole `depends` vypočítané položky odpovídá výrazu
- **Zobrazení v UI**: ukázání, která pole výraz používá
- **Bezpečnost**: ověření, že uživatel referencuje pouze povolená pole

```typescript
const r = logic.validateExpression({
  $round: [
    {
      $multiply: [
        { $multiply: ['$unitPrice', '$quantity'] },
        { $subtract: [1, '$discount'] },
      ],
    },
    2,
  ],
});

console.log(r.referencedFields);
// Set { 'unitPrice', 'quantity', 'discount' }
```

Tečkové reference zahrnují celou cestu:

```typescript
const r = logic.validateExpression({
  $concat: ['$user.name', ' (', '$user.role', ')'],
});

console.log(r.referencedFields);
// Set { 'user.name', 'user.role' }
```

## Běžné validační vzory

### Vzor 1: Validace před uložením

Když uživatel definuje výraz vypočítané položky přes UI, zvalidujte před uložením:

```typescript
function saveComputedField(
  logic: Logic,
  bucket: string,
  fieldName: string,
  depends: string[],
  expr: Expression,
): { ok: boolean; errors?: string[] } {
  // Krok 1: Validace výrazu
  const result = logic.validateExpression(expr);

  if (!result.valid) {
    return { ok: false, errors: result.errors };
  }

  // Krok 2: Kontrola, že všechna referencovaná pole jsou v depends
  for (const field of result.referencedFields) {
    if (!depends.includes(field)) {
      return {
        ok: false,
        errors: [`Expression references '$${field}' which is not in depends`],
      };
    }
  }

  return { ok: true };
}
```

### Vzor 2: Omezení povolených polí

Povolte uživateli referencovat pouze specifická pole:

```typescript
function validateUserExpression(
  logic: Logic,
  expr: Expression,
  allowedFields: string[],
): { valid: boolean; errors: string[] } {
  const result = logic.validateExpression(expr);
  const errors = [...result.errors];

  for (const field of result.referencedFields) {
    if (!allowedFields.includes(field)) {
      errors.push(`Field '${field}' is not available. Allowed: ${allowedFields.join(', ')}`);
    }
  }

  return { valid: errors.length === 0, errors };
}

// Použití
const check = validateUserExpression(
  logic,
  { $add: ['$price', '$secretField'] },
  ['price', 'quantity', 'name'],
);
// check.valid → false
// check.errors → ["Field 'secretField' is not available. Allowed: price, quantity, name"]
```

## Kompletní příklad: Sestavovač výrazů s validací

Kompletní příklad ukazující, jak validovat výrazy z uživatelského vstupu:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, type Expression } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start();
  const logic = await Logic.start({ store });

  // Simulace uživatelem dodaných výrazů
  const userExpressions: { name: string; expr: Expression }[] = [
    {
      name: 'Total price',
      expr: { $multiply: ['$price', '$quantity'] },
    },
    {
      name: 'Bad operator',
      expr: { $explode: ['$a', '$b'] } as any,
    },
    {
      name: 'Wrong argument shape',
      expr: { $add: 'oops' } as any,
    },
    {
      name: 'Discount label',
      expr: {
        $concat: [
          '$productName',
          ': ',
          { $round: [{ $multiply: ['$price', { $subtract: [1, '$discount'] }] }, 2] },
        ],
      },
    },
    {
      name: 'Empty reference',
      expr: { $add: ['$', 5] } as any,
    },
  ];

  for (const { name, expr } of userExpressions) {
    const result = logic.validateExpression(expr);

    if (result.valid) {
      console.log(`✓ "${name}" is valid`);
      console.log(`  Fields: ${[...result.referencedFields].join(', ')}`);
    } else {
      console.log(`✗ "${name}" has errors:`);
      for (const err of result.errors) {
        console.log(`  - ${err}`);
      }
    }
    console.log();
  }

  await logic.destroy();
  await store.stop();
}

main();

// Výstup:
// ✓ "Total price" is valid
//   Fields: price, quantity
//
// ✗ "Bad operator" has errors:
//   - Unknown operator: $explode
//
// ✗ "Wrong argument shape" has errors:
//   - $add: expected an array of 2 elements
//
// ✓ "Discount label" is valid
//   Fields: productName, price, discount
//
// ✗ "Empty reference" has errors:
//   - Empty field reference "$"
```

## Cvičení

Napište validační funkci `checkComputedExpr(logic, expr, depends)`, která:

1. Zvaliduje výraz pomocí `validateExpression()`
2. Zkontroluje, že každé `referencedField` je v poli `depends`
3. Vrátí `{ valid: boolean, errors: string[] }`

Otestujte ji s:
- `expr: { $add: ['$a', '$b'] }`, `depends: ['a', 'b']` — validní
- `expr: { $add: ['$a', '$c'] }`, `depends: ['a', 'b']` — chyba ohledně `$c`
- `expr: { $explode: 42 }`, `depends: []` — chyba ohledně neznámého operátoru

<details>
<summary>Řešení</summary>

```typescript
function checkComputedExpr(
  logic: Logic,
  expr: Expression,
  depends: string[],
): { valid: boolean; errors: string[] } {
  const result = logic.validateExpression(expr);
  const errors = [...result.errors];

  // Kontrola, že všechna referencovaná pole jsou deklarována v depends
  for (const field of result.referencedFields) {
    if (!depends.includes(field)) {
      errors.push(
        `Expression references '$${field}' but it's not in depends: [${depends.join(', ')}]`,
      );
    }
  }

  return { valid: errors.length === 0, errors };
}

// Test 1: validní
const r1 = checkComputedExpr(logic, { $add: ['$a', '$b'] }, ['a', 'b']);
// r1 → { valid: true, errors: [] }

// Test 2: chybějící závislost
const r2 = checkComputedExpr(logic, { $add: ['$a', '$c'] }, ['a', 'b']);
// r2 → { valid: false, errors: ["Expression references '$c' but it's not in depends: [a, b]"] }

// Test 3: neznámý operátor
const r3 = checkComputedExpr(logic, { $explode: 42 } as any, []);
// r3 → { valid: false, errors: ['Unknown operator: $explode'] }
```

</details>

## Shrnutí

- `validateExpression()` kontroluje strukturu výrazu **před** vyhodnocením — zachytí překlepy a chybné vstupy včas
- `ValidationResult` poskytuje `valid` (boolean), `errors` (string[]) a `referencedFields` (Set)
- Validátor kontroluje: známé operátory, tvary argumentů, jediný operátorový klíč, žádné neoperátorové klíče, neprázdné reference polí a hloubku vnoření (max 50)
- `referencedFields` vypíše všechna pole, ze kterých výraz čte — užitečné pro kontrolu závislostí a řízení přístupu
- Vždy validujte uživatelem dodané výrazy před uložením nebo vyhodnocením
- Kombinujte validaci s `referencedFields` pro vynucení povolených polí a správných polí `depends`

## Reference API

- [Validator](../../reference/validator.md) — `validateExpression()`, `ValidationResult`

---

Další: [Definice vypočítaných položek](../04-vypocitane-polozky/01-definice-vypocitanych-polozek.md)
