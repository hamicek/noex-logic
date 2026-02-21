# Part 2: Getting Started

This section covers the fundamental building blocks of noex-logic. You'll learn how to create a Logic instance, write your first expressions, and define a computed field that recomputes automatically.

## Chapters

### [2.1 Your First Logic Instance](./01-first-logic.md)

Create and manage a Logic instance:
- Installation
- `Logic.start()` and `LogicConfig`
- `settle()` and `destroy()`
- Complete lifecycle example

### [2.2 Expression Basics](./02-expressions-basics.md)

Understand the expression language fundamentals:
- Literals, field references, and operators
- `EvalContext` — the evaluation context
- Nesting and composition
- A working order calculator

### [2.3 First Computed Field](./03-first-computed-field.md)

Define your first auto-computed value:
- `defineComputed()` and `ComputedFieldDefinition`
- Automatic recomputation on insert and update
- `settle()` for reliable test assertions
- A simple e-shop example

## Exercise

By the end of this section, you'll build a product catalog with computed selling prices.

---

Start with: [Your First Logic Instance](./01-first-logic.md)
