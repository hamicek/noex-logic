# Learning noex-logic

A comprehensive guide for Node.js developers who want to master declarative business logic. This guide teaches not just the API, but the **way of thinking** in expression-driven computed fields, derived views, and integrity constraints.

## Who Is This For?

- Node.js / TypeScript developers (intermediate+)
- You know `@hamicek/noex-store` basics (buckets, schemas, CRUD)
- You don't need prior SQL or Datalog experience
- You're looking for a declarative way to express computed values, cross-bucket queries, and validation rules

## Learning Path

### Part 1: Introduction

Understand why a declarative logic layer exists and what problems it solves.

| Chapter | Description |
|---------|-------------|
| [1.1 Why noex-logic?](./01-introduction/01-why-logic.md) | Problems with hand-written computed values, ad-hoc views, and scattered validation |
| [1.2 Key Concepts](./01-introduction/02-key-concepts.md) | Overview of Expression Evaluator, Computed Fields, Derived Views, and Integrity Constraints |

### Part 2: Getting Started

Learn the fundamental building blocks.

| Chapter | Description |
|---------|-------------|
| [2.1 Your First Logic Instance](./02-getting-started/01-first-logic.md) | Installation, `Logic.start()`, lifecycle, and cleanup |
| [2.2 Expression Basics](./02-getting-started/02-expressions-basics.md) | Literals, field references, operators, nesting, and `EvalContext` |
| [2.3 First Computed Field](./02-getting-started/03-first-computed-field.md) | `defineComputed()`, automatic recomputation on insert and update |

### Part 3: Expression Language

Master the full expression system.

| Chapter | Description |
|---------|-------------|
| [3.1 Operator Categories](./03-expression-language/01-operator-categories.md) | All 6 categories: arithmetic, comparison, logical, string, date, aggregate |
| [3.2 Field References](./03-expression-language/02-field-references.md) | Simple references, dot-path, undefined fields, and context variables |
| [3.3 Nesting and Composition](./03-expression-language/03-nesting-and-composition.md) | Complex expressions with `$cond`, pricing formulas, and dynamic labels |
| [3.4 Validation](./03-expression-language/04-validation.md) | `validateExpression()`, `ValidationResult`, and safe user input handling |

### Part 4: Computed Fields

Automate calculations across your data.

| Chapter | Description |
|---------|-------------|
| [4.1 Defining Computed Fields](./04-computed-fields/01-defining-computed-fields.md) | `ComputedFieldDefinition`, `defineComputed()`, `dropComputed()` |
| [4.2 Dependency Chains](./04-computed-fields/02-dependency-chains.md) | Topological sorting, cycle detection, and multi-level dependencies |
| [4.3 Recomputation Lifecycle](./04-computed-fields/03-recomputation-lifecycle.md) | When recomputation triggers, infinite loop prevention, and `settle()` |

### Part 5: Derived Views — Basics

Create cross-bucket queries declaratively.

| Chapter | Description |
|---------|-------------|
| [5.1 What Are Derived Views?](./05-derived-views-basics/01-what-are-views.md) | The concept, `DerivedViewDefinition`, `defineView()`, and `queryView()` |
| [5.2 Single-Source Views](./05-derived-views-basics/02-single-source-views.md) | Filtering, field selection, and aliases over one bucket |
| [5.3 Filtering and Selecting](./05-derived-views-basics/03-filtering-and-selecting.md) | `where`, computed select fields, `orderBy`, and `limit` |

### Part 6: Joins

Combine data from multiple buckets.

| Chapter | Description |
|---------|-------------|
| [6.1 Join Basics](./06-joins/01-join-basics.md) | Multi-source `from`, equi-join conditions, and cross-alias select |
| [6.2 Multi-Source Queries](./06-joins/02-multi-source-queries.md) | Three-way joins, post-join filtering, and performance considerations |
| [6.3 View-to-View References](./06-joins/03-view-to-view.md) | `@viewName` syntax, cyclic detection, and layered views |

### Part 7: Aggregations

Group and summarize data.

| Chapter | Description |
|---------|-------------|
| [7.1 GroupBy Basics](./07-aggregations/01-groupby-basics.md) | Single and multi-field grouping, `$group` context variable |
| [7.2 Aggregate Operators](./07-aggregations/02-aggregate-operators.md) | `$sum`, `$avg`, `$min`, `$max`, `$count` in grouped views |
| [7.3 Complex Aggregations](./07-aggregations/03-complex-aggregations.md) | Joins + groupBy + having, nested expressions in select |

### Part 8: Constraints

Enforce data integrity declaratively.

| Chapter | Description |
|---------|-------------|
| [8.1 Record Constraints](./08-constraints/01-record-constraints.md) | `ConstraintDefinition`, `validateRecord()`, `ConstraintViolationError` |
| [8.2 Group Constraints](./08-constraints/02-group-constraints.md) | `scope: 'group'`, `groupBy`, `validateGroup()` |
| [8.3 Constraint Patterns](./08-constraints/03-constraint-patterns.md) | Ranges, business rules, computed field validation |

### Part 9: Reactivity

Keep views up to date automatically.

| Chapter | Description |
|---------|-------------|
| [9.1 Reactive Views](./09-reactivity/01-reactive-views.md) | `reactive: true`, automatic refresh on source data changes |
| [9.2 Subscribe and Unsubscribe](./09-reactivity/02-subscribe-and-unsubscribe.md) | `subscribeView()`, callback semantics, and cleanup |
| [9.3 Settle and Testing](./09-reactivity/03-settle-and-testing.md) | `logic.settle()`, test patterns for reactive views |

### Part 10: Persistence

Save and restore logic definitions.

| Chapter | Description |
|---------|-------------|
| [10.1 Saving Definitions](./10-persistence/01-saving-definitions.md) | `persistence` option, automatic save/delete, key prefixes |
| [10.2 Restore on Start](./10-persistence/02-restore-on-start.md) | Loading order, error handling, and restart recovery |

### Part 11: Architecture

Understand the internals.

| Chapter | Description |
|---------|-------------|
| [11.1 Data Flow](./11-architecture/01-data-flow.md) | Store events, Logic subsystems, and the orchestration pipeline |
| [11.2 Materialization Strategies](./11-architecture/02-materialization-strategies.md) | Full, incremental-simple, incremental-join, incremental-aggregate |
| [11.3 Performance](./11-architecture/03-performance.md) | Optimization tips, memory footprint, and benchmarking |

### Part 12: Projects

Apply everything in real-world projects.

| Chapter | Description |
|---------|-------------|
| [12.1 Invoice System](./12-projects/01-invoice-system.md) | Computed totals, cross-bucket views, validation, and reactive dashboard |
| [12.2 Analytics Dashboard](./12-projects/02-analytics-dashboard.md) | Real-time aggregation with reactive views and groupBy |
| [12.3 Inventory with Rules](./12-projects/03-inventory-with-rules.md) | Stock tracking, constraints, and noex-rules integration |

## Chapter Format

Each chapter includes:

1. **Introduction** - What you'll learn and why it matters
2. **Theory** - Concept explanation with ASCII diagrams and comparison tables
3. **Example** - Complete runnable TypeScript code with progressive steps
4. **Exercise** - Practical task with hidden solution
5. **Summary** - Key takeaways
6. **Next Steps** - Link to next chapter

## Getting Help

- [API Reference](../reference/index.md) - Complete API reference documentation

---

Ready to start? Begin with [Why noex-logic?](./01-introduction/01-why-logic.md)
