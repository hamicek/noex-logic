# View Compiler

> Compiles a view definition into an executable function that transforms source data through a join → filter → groupBy → select → orderBy → limit pipeline.

## Import

```typescript
import { compileView, ViewCompilationError } from '@hamicek/noex-logic';

import type { CompiledViewFn } from '@hamicek/noex-logic';
```

## Functions

### compileView()

```typescript
compileView(definition: DerivedViewDefinition): CompiledViewFn
```

Compiles a [`DerivedViewDefinition`](./07-view-manager.md#derivedviewdefinition) into an executable function. The compiled function performs all data transformation synchronously — the caller is responsible for fetching source data.

**Pipeline stages:**

1. **Join** — Start with the first alias, then join each subsequent alias using hash join (or cross join if no conditions match).
2. **Filter** — Apply `where` conditions to joined rows.
3. **GroupBy + Select** — If `groupBy` is specified, group rows and evaluate aggregate expressions; otherwise, apply `select` directly to each row.
4. **OrderBy** — Sort results by the specified fields.
5. **Limit** — Truncate to the specified maximum number of rows.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| definition | [`DerivedViewDefinition`](./07-view-manager.md#derivedviewdefinition) | yes | View definition to compile |

**Returns:** [`CompiledViewFn`](#compiledviewfn)

**Throws:** [`ViewCompilationError`](#viewcompilationerror) — definition is invalid (no sources, malformed alias.field reference)

**Example:**

```typescript
import { compileView, createEvaluator } from '@hamicek/noex-logic';

const evaluator = createEvaluator();

const fn = compileView({
  name: 'active-users',
  from: { u: 'users' },
  where: { 'u.active': true },
  select: {
    id: 'u.id',
    name: 'u.name',
    email: 'u.email',
  },
  orderBy: [{ field: 'name' }],
});

const sources = { u: allUsers };
const results = fn(sources, evaluator);
```

---

## Types

### CompiledViewFn

Function signature of a compiled view.

```typescript
type CompiledViewFn = (
  sources: Readonly<Record<string, readonly Record<string, unknown>[]>>,
  evaluator: ExpressionEvaluator,
) => Record<string, unknown>[]
```

| Parameter | Type | Description |
|-----------|------|-------------|
| sources | `Record<string, readonly Record<string, unknown>[]>` | Alias → source records mapping |
| evaluator | `ExpressionEvaluator` | Expression evaluator for computed select fields |

**Returns:** `Record<string, unknown>[]` — array of output records

---

### ViewCompilationError

Thrown when a view definition cannot be compiled.

```typescript
class ViewCompilationError extends Error {
  constructor(message: string)
}
```

Possible causes:

- No sources in `from`
- Malformed alias.field reference (missing dot, empty alias or field)

---

## Select Behavior

The `select` clause maps output field names to values. Two forms are supported:

**Plain field reference** — `'alias.field'` — resolves to the field value from the specified alias:

```typescript
select: {
  name: 'u.name',       // output.name = user record's name field
  total: 'o.total',     // output.total = order record's total field
}
```

**Expression** — an [`Expression`](./02-expression-evaluator.md#expression) evaluated against the joined row:

```typescript
select: {
  lineTotal: { $multiply: ['$i.quantity', '$i.unitPrice'] },
  label: { $concat: ['$u.firstName', ' ', '$u.lastName'] },
}
```

In expressions, field references use `$alias.field` format (with the `$` prefix).

---

## GroupBy Behavior

When `groupBy` is specified, rows are grouped by the values of the specified fields, then `select` is evaluated once per group.

The evaluation context for grouped views provides:

- `record` — nested alias records from the group's representative row (first row in the group). Used for `$alias.field` references.
- `vars.$group` — array of flat records with `alias.field` keys. Used by aggregate operators (`$sum`, `$avg`, `$count`, `$min`, `$max`).

**Example:**

```typescript
{
  groupBy: 'o.customerId',
  select: {
    customer: 'o.customerId',                // from representative row
    totalSpent: { $sum: 'o.amount' },        // aggregates over $group
    orderCount: { $count: 'o.id' },          // count of group members
    avgOrder: { $avg: 'o.amount' },          // average over group
  },
}
```

---

## OrderBy Behavior

Results are sorted by the specified fields in order. The sort is stable — equal values preserve their relative order.

- `null` and `undefined` values sort first (before all other values).
- Numbers are compared numerically.
- All other values are compared by string locale comparison.
- Default direction is `'asc'`.

---

## See Also

- [View Manager](./07-view-manager.md) — `ViewManager.define()` uses `compileView()` internally
- [View Materializer](./09-view-materializer.md) — executes the compiled function
- [Expression Evaluator](./02-expression-evaluator.md) — expression evaluation engine
- [Operators](./03-operators.md) — aggregate operators for grouped views
- [Errors](./14-errors.md) — `ViewCompilationError`
- **Source:** [`src/views/view-compiler.ts`](../../src/views/view-compiler.ts)
