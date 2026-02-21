# Part 8: Constraints

Enforce data integrity by declaring rules that records must satisfy before mutations are accepted. Constraints catch invalid data **before** it reaches the store — no manual validation boilerplate needed.

| Chapter | Description |
|---------|-------------|
| [8.1 Record Constraints](./01-record-constraints.md) | Single-record validation with `ConstraintDefinition`, `validateRecord()`, and `ConstraintViolationError` |
| [8.2 Group Constraints](./02-group-constraints.md) | Cross-record validation with `scope: 'group'`, `groupBy`, and `validateGroup()` |
| [8.3 Constraint Patterns](./03-constraint-patterns.md) | Practical patterns: ranges, enums, business rules, and combining constraints with computed fields |

---

Back to [Learning Path](../index.md) | Next part: [Reactivity](../09-reactivity/index.md)
