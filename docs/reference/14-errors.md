# Errors

> Complete catalog of error classes thrown by `@hamicek/noex-logic` — each with its constructor, properties, and the conditions that trigger it.

## Import

```typescript
import {
  ExpressionError,
  CyclicDependencyError,
  ViewError,
  ViewCompilationError,
  CyclicViewDependencyError,
  ConstraintViolationError,
} from '@hamicek/noex-logic';
```

---

## ExpressionError

Thrown during expression evaluation when the evaluator encounters an invalid expression structure or an unknown operator.

**Extends:** `Error`

```typescript
class ExpressionError extends Error {
  name: 'ExpressionError';
  constructor(message: string);
}
```

| Property | Type | Description |
|----------|------|-------------|
| `name` | `'ExpressionError'` | Always `'ExpressionError'` |
| `message` | `string` | Description of what went wrong |

### When Thrown

| Condition | Example Message |
|-----------|-----------------|
| Unknown operator | `Unknown operator: $foo` |
| Multiple `$`-prefixed keys in one object | `Expression operator must have exactly one $-prefixed key, got 2: $add, $mul` |

### Example

```typescript
import { createEvaluator, ExpressionError } from '@hamicek/noex-logic';

const evaluator = createEvaluator();

try {
  evaluator.evaluate({ $unknownOp: 1 }, { record: {} });
} catch (err) {
  if (err instanceof ExpressionError) {
    console.log(err.name);    // 'ExpressionError'
    console.log(err.message); // 'Unknown operator: $unknownOp'
  }
}
```

**Source:** [`src/expr/evaluator.ts`](../../src/expr/evaluator.ts)

---

## CyclicDependencyError

Thrown when computed field dependencies contain a cycle, making topological ordering impossible.

**Extends:** `Error`

```typescript
class CyclicDependencyError extends Error {
  readonly fields: readonly string[];
  name: 'CyclicDependencyError';
  constructor(fields: readonly string[]);
}
```

| Property | Type | Description |
|----------|------|-------------|
| `name` | `'CyclicDependencyError'` | Always `'CyclicDependencyError'` |
| `message` | `string` | `'Cyclic dependency detected among computed fields: a, b'` |
| `fields` | `readonly string[]` | Names of the fields involved in the cycle |

### When Thrown

Thrown by `topologicalSort()` (and therefore by `logic.defineComputed()`) when computed fields form a dependency cycle. For example, field `a` depends on `b` and `b` depends on `a`.

### Example

```typescript
import { CyclicDependencyError } from '@hamicek/noex-logic';

try {
  await logic.defineComputed('orders', {
    a: { depends: ['b'], expr: '$b' },
    b: { depends: ['a'], expr: '$a' },
  });
} catch (err) {
  if (err instanceof CyclicDependencyError) {
    console.log(err.fields); // ['a', 'b']
  }
}
```

**Source:** [`src/computed/dependency-graph.ts`](../../src/computed/dependency-graph.ts)

---

## ViewError

Thrown for general view operation errors — e.g., referencing a view that doesn't exist.

**Extends:** `Error`

```typescript
class ViewError extends Error {
  name: 'ViewError';
  constructor(message: string);
}
```

| Property | Type | Description |
|----------|------|-------------|
| `name` | `'ViewError'` | Always `'ViewError'` |
| `message` | `string` | Description of the error |

### When Thrown

| Condition | Example |
|-----------|---------|
| Querying a non-existent view | `logic.queryView('nonexistent')` |
| Subscribing to a non-existent view | `logic.subscribeView('nonexistent', cb)` |
| Explaining a non-existent view | `logic.explainView('nonexistent')` |
| Dropping a non-existent view | `logic.dropView('nonexistent')` |

### Example

```typescript
import { ViewError } from '@hamicek/noex-logic';

try {
  await logic.queryView('nonexistent');
} catch (err) {
  if (err instanceof ViewError) {
    console.log(err.message); // 'View "nonexistent" not found'
  }
}
```

**Source:** [`src/views/view-manager.ts`](../../src/views/view-manager.ts)

---

## ViewCompilationError

Thrown when a view definition cannot be compiled into an executable function.

**Extends:** `Error`

```typescript
class ViewCompilationError extends Error {
  name: 'ViewCompilationError';
  constructor(message: string);
}
```

| Property | Type | Description |
|----------|------|-------------|
| `name` | `'ViewCompilationError'` | Always `'ViewCompilationError'` |
| `message` | `string` | Description of the compilation error |

### When Thrown

| Condition | Example |
|-----------|---------|
| Empty `from` object (no sources) | `{ name: 'v', from: {}, select: {} }` |

### Example

```typescript
import { ViewCompilationError } from '@hamicek/noex-logic';

try {
  await logic.defineView({
    name: 'bad-view',
    from: {},
    select: { x: 1 },
  });
} catch (err) {
  if (err instanceof ViewCompilationError) {
    console.log(err.message);
  }
}
```

**Source:** [`src/views/view-compiler.ts`](../../src/views/view-compiler.ts)

---

## CyclicViewDependencyError

Thrown when view-to-view references form a dependency cycle (e.g., view A references `@B` and view B references `@A`).

**Extends:** `Error`

```typescript
class CyclicViewDependencyError extends Error {
  readonly viewName: string;
  name: 'CyclicViewDependencyError';
  constructor(viewName: string);
}
```

| Property | Type | Description |
|----------|------|-------------|
| `name` | `'CyclicViewDependencyError'` | Always `'CyclicViewDependencyError'` |
| `message` | `string` | `'Cyclic dependency detected involving view "viewName"'` |
| `viewName` | `string` | Name of the view involved in the cycle |

### When Thrown

Thrown by `logic.defineView()` when a view's `from` sources reference other views (via `@viewName`) that form a cycle.

### Example

```typescript
import { CyclicViewDependencyError } from '@hamicek/noex-logic';

// View A depends on B, and B depends on A
await logic.defineView({
  name: 'view-a',
  from: { b: '@view-b' },
  select: { x: '$b.x' },
});

try {
  await logic.defineView({
    name: 'view-b',
    from: { a: '@view-a' },
    select: { y: '$a.y' },
  });
} catch (err) {
  if (err instanceof CyclicViewDependencyError) {
    console.log(err.viewName); // 'view-b'
  }
}
```

**Source:** [`src/views/view-manager.ts`](../../src/views/view-manager.ts)

---

## ConstraintViolationError

Thrown when a store mutation violates an integrity constraint — the constraint's expression evaluated to a falsy value.

**Extends:** `Error`

```typescript
class ConstraintViolationError extends Error {
  readonly constraintName: string;
  name: 'ConstraintViolationError';
  constructor(constraintName: string, message: string);
}
```

| Property | Type | Description |
|----------|------|-------------|
| `name` | `'ConstraintViolationError'` | Always `'ConstraintViolationError'` |
| `message` | `string` | The `message` from the constraint definition |
| `constraintName` | `string` | Name of the violated constraint |

### When Thrown

Thrown by the constraint manager's validation hooks when an insert, update, or delete operation produces a record that fails a constraint's expression. The error message comes from the `ConstraintDefinition.message` field.

### Example

```typescript
import { ConstraintViolationError } from '@hamicek/noex-logic';

await logic.defineConstraint({
  name: 'positive-price',
  on: 'products',
  expr: { $gt: ['$price', 0] },
  message: 'Price must be positive',
});

try {
  await store.put('products', 'p1', { name: 'Widget', price: -5 });
} catch (err) {
  if (err instanceof ConstraintViolationError) {
    console.log(err.constraintName); // 'positive-price'
    console.log(err.message);        // 'Price must be positive'
  }
}
```

**Source:** [`src/constraints/constraint-manager.ts`](../../src/constraints/constraint-manager.ts)

---

## Error Hierarchy

All error classes extend the built-in `Error` class directly. There is no intermediate base class.

```
Error
├── ExpressionError
├── CyclicDependencyError
├── ViewError
├── ViewCompilationError
├── CyclicViewDependencyError
└── ConstraintViolationError
```

Each error sets its `name` property in the constructor, so `err.name` reliably identifies the error type. You can use either `instanceof` or `err.name === 'ExpressionError'` for catching.

---

## See Also

- [Expression Evaluator](./02-expression-evaluator.md) — throws `ExpressionError`
- [Dependency Graph](./06-dependency-graph.md) — throws `CyclicDependencyError`
- [View Manager](./07-view-manager.md) — throws `ViewError`, `CyclicViewDependencyError`
- [View Compiler](./08-view-compiler.md) — throws `ViewCompilationError`
- [Constraint Manager](./11-constraint-manager.md) — throws `ConstraintViolationError`
- [Types](./13-types.md) — all exported type definitions
