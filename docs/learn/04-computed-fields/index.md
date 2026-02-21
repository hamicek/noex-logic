# Part 4: Computed Fields

Deep dive into computed fields — defining them formally, understanding dependency chains with topological sorting, cycle detection, and the recomputation lifecycle.

| Chapter | Description |
|---------|-------------|
| [4.1 Defining Computed Fields](./01-defining-computed-fields.md) | `ComputedFieldDefinition`, `defineComputed()`, `dropComputed()`, and recomputing existing records |
| [4.2 Dependency Chains](./02-dependency-chains.md) | Topological sorting, cycle detection, and multi-level dependencies |
| [4.3 Recomputation Lifecycle](./03-recomputation-lifecycle.md) | When recomputation triggers, infinite loop prevention, and `settle()` |

---

Back to [Learning Path](../index.md) | Next part: [Derived Views — Basics](../05-derived-views-basics/index.md)
