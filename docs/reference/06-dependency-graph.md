# Dependency Graph

> Topological sorting of computed field dependencies using Kahn's algorithm — detects cycles and produces a safe computation order.

## Import

```typescript
import {
  topologicalSort,
  CyclicDependencyError,
} from '@hamicek/noex-logic';
```

## Functions

### topologicalSort()

```typescript
function topologicalSort(
  fields: Readonly<Record<string, { readonly depends: readonly string[] }>>,
): string[]
```

Sorts computed fields based on inter-dependencies so that each field is computed after all its computed dependencies. Source field dependencies (fields not present in the `fields` map) are ignored for ordering purposes.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| fields | `Readonly<Record<string, { readonly depends: readonly string[] }>>` | yes | Map of field name to an object with a `depends` array |

**Returns:** `string[]` — field names in computation order (dependencies before dependents)

**Throws:** [`CyclicDependencyError`](#cyclicdependencyerror) — if a dependency cycle exists among computed fields

**Example:**

```typescript
const order = topologicalSort({
  subtotal: { depends: ['quantity', 'unitPrice'] },
  total: { depends: ['subtotal', 'taxRate'] },
  discounted: { depends: ['total', 'discount'] },
});
// ['subtotal', 'total', 'discounted']
```

In this example, `quantity`, `unitPrice`, `taxRate`, and `discount` are source fields (not in the map) — they are ignored for ordering. `total` depends on computed field `subtotal`, and `discounted` depends on computed field `total`, so the order is `subtotal → total → discounted`.

---

### Algorithm

`topologicalSort` uses **Kahn's algorithm**:

1. **Build the graph** — for each field, count how many computed fields it depends on (in-degree). Source field dependencies are excluded.
2. **Seed the queue** — fields with in-degree 0 (no computed dependencies) are added to the processing queue.
3. **Process** — take a field from the queue, add it to the result, and decrement the in-degree of all fields that depend on it. If a field's in-degree reaches 0, add it to the queue.
4. **Cycle check** — if the result is shorter than the input, some fields were never processed due to circular dependencies. The remaining fields are reported in `CyclicDependencyError`.

**Walkthrough:**

```
Input:
  a: depends on [x]         ← x is a source field
  b: depends on [a, y]      ← a is computed, y is source
  c: depends on [b]         ← b is computed

Step 1 — In-degrees (computed deps only):
  a: 0    b: 1 (a)    c: 1 (b)

Step 2 — Queue: [a]

Step 3 — Process:
  a → result: [a], decrement b → in-degree 0, queue: [b]
  b → result: [a, b], decrement c → in-degree 0, queue: [c]
  c → result: [a, b, c], queue empty

Result: ['a', 'b', 'c']
```

---

## Errors

### CyclicDependencyError

Thrown when `topologicalSort` detects a cycle among computed field dependencies.

```typescript
class CyclicDependencyError extends Error {
  readonly fields: readonly string[];
  constructor(fields: readonly string[]);
}
```

| Property | Type | Description |
|----------|------|-------------|
| `name` | `string` | Always `'CyclicDependencyError'` |
| `fields` | `readonly string[]` | Field names involved in the cycle |
| `message` | `string` | `'Cyclic dependency detected among computed fields: a, b'` |

**When thrown:** The `fields` array contains only the fields that could not be resolved — fields outside the cycle are still sorted successfully but the function throws instead of returning a partial result.

**Example:**

```typescript
try {
  topologicalSort({
    a: { depends: ['b'] },
    b: { depends: ['c'] },
    c: { depends: ['a'] },
  });
} catch (err) {
  if (err instanceof CyclicDependencyError) {
    console.log(err.fields); // ['a', 'b', 'c']
  }
}
```

**Partial cycle:**

```typescript
try {
  topologicalSort({
    x: { depends: [] },        // no cycle — would be sorted first
    a: { depends: ['b'] },     // cycle: a → b → a
    b: { depends: ['a'] },
  });
} catch (err) {
  if (err instanceof CyclicDependencyError) {
    console.log(err.fields); // ['a', 'b'] — x is not included
  }
}
```

---

## See Also

- [Computed Manager](./05-computed-manager.md) — uses `topologicalSort` during `define()`
- **Source:** [`src/computed/dependency-graph.ts`](../../src/computed/dependency-graph.ts)
