# Part 3: Expression Language

This section covers the full expression system in depth. You've seen the basics — literals, field references, and a few operators. Now you'll master all 38 built-in operators, learn advanced field reference patterns, compose complex nested expressions, and validate user-supplied expressions before evaluation.

## Chapters

### [3.1 Operator Categories](./01-operator-categories.md)

All 38 operators organized by category:
- Arithmetic, comparison, logical, string, date, and aggregate
- 2–3 examples per category
- Null handling and edge cases

### [3.2 Field References](./02-field-references.md)

Access data from records and variables:
- Simple references and dot-path notation
- Undefined field behavior
- Context variables via `vars`

### [3.3 Nesting and Composition](./03-nesting-and-composition.md)

Build complex expressions from simple parts:
- Conditional logic with `$cond`
- Pricing formulas with discounts and tax
- Dynamic labels and multi-step calculations

### [3.4 Validation](./04-validation.md)

Check expressions before evaluation:
- `validateExpression()` and `ValidationResult`
- Error messages for common mistakes
- Safe handling of user-supplied expressions

## Exercise

By the end of this section, you'll build a complete invoice line calculator with conditional discounts, tax, date handling, and input validation.

---

Start with: [Operator Categories](./01-operator-categories.md)
