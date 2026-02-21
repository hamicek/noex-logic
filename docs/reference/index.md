# noex-logic API Reference

> Complete reference documentation for `@hamicek/noex-logic` — expression evaluation, computed fields, derived views, and integrity constraints for noex-store.

## How to Use This Reference

This reference is organized by module. Each page documents every public method, type, and option with precise signatures, parameter tables, and short examples.

**Already using noex-logic?** Use this reference to quickly look up exact method signatures, option defaults, error conditions, and type definitions.

## Reference Documents

### Core

| Document | Description |
|----------|-------------|
| [Logic](./01-logic.md) | `Logic.start()`, computed fields, derived views, constraints, expression utilities, and lifecycle methods |
| [Expression Evaluator](./02-expression-evaluator.md) | `createEvaluator()`, `ExpressionEvaluator`, `evaluate()`, `registerOperator()`, field references, and `EvalContext` |
| [Operators](./03-operators.md) | All 30+ built-in operators — arithmetic, comparison, logical, string, date, and aggregate |
| [Expression Validation](./04-expression-validation.md) | `validateExpression()`, `ValidationResult`, and expression tree validation rules |

### Computed Fields

| Document | Description |
|----------|-------------|
| [Computed Manager](./05-computed-manager.md) | `ComputedManager`, `define()`, `drop()`, reactive recomputation, and `ComputedFieldsConfig` |
| [Dependency Graph](./06-dependency-graph.md) | `topologicalSort()`, `CyclicDependencyError`, and dependency resolution |

### Derived Views

| Document | Description |
|----------|-------------|
| [View Manager](./07-view-manager.md) | `ViewManager`, `define()`, `drop()`, `query()`, `subscribe()`, `explain()`, and `DerivedViewDefinition` |
| [View Compiler](./08-view-compiler.md) | `compileView()`, `CompiledViewFn`, compilation pipeline, and `ViewCompilationError` |
| [View Materializer](./09-view-materializer.md) | `ViewMaterializer`, per-view result caching, incremental delta application, and `ViewDelta` |
| [View States](./10-view-states.md) | `SimpleViewState`, `JoinIndex`, `JoinViewState`, `AggregateViewState`, `selectStrategy()`, and `ViewStrategy` |

### Constraints

| Document | Description |
|----------|-------------|
| [Constraint Manager](./11-constraint-manager.md) | `ConstraintManager`, `define()`, `validate()`, `validateGroup()`, and `ConstraintViolationError` |

### Infrastructure

| Document | Description |
|----------|-------------|
| [Logic Persistence](./12-logic-persistence.md) | `LogicPersistence`, storage key prefixes, restore ordering, and `StorageAdapter` integration |
| [Types](./13-types.md) | All exported types and interfaces — `Expression`, `DerivedViewDefinition`, `ConstraintDefinition`, `LogicConfig`, and more |
| [Errors](./14-errors.md) | Complete catalog of error classes: `ExpressionError`, `CyclicDependencyError`, `ViewError`, `ConstraintViolationError`, and more |

## Quick Import Guide

```typescript
// Main import — Logic class
import { Logic } from '@hamicek/noex-logic';

// Expression evaluator factory
import { createEvaluator } from '@hamicek/noex-logic';

// Expression validation
import { validateExpression } from '@hamicek/noex-logic';

// Types for computed fields
import type {
  ComputedFieldDefinition,
  ComputedFieldsConfig,
} from '@hamicek/noex-logic';

// Types for derived views
import type {
  DerivedViewDefinition,
  DerivedViewExplanation,
  DerivedViewInfo,
  OrderBySpec,
} from '@hamicek/noex-logic';

// Types for constraints
import type {
  ConstraintDefinition,
} from '@hamicek/noex-logic';

// Expression types
import type {
  Expression,
  ExpressionOperator,
  EvalContext,
  OperatorFn,
  ValidationResult,
} from '@hamicek/noex-logic';

// Configuration
import type { LogicConfig } from '@hamicek/noex-logic';

// Error classes
import {
  ExpressionError,
  CyclicDependencyError,
  ViewError,
  CyclicViewDependencyError,
  ViewCompilationError,
  ConstraintViolationError,
} from '@hamicek/noex-logic';

// Lower-level classes (advanced usage)
import {
  ExpressionEvaluator,
  ComputedManager,
  ViewManager,
  ConstraintManager,
  LogicPersistence,
} from '@hamicek/noex-logic';
```

## Source Code

- [Source code](../../src/) — TypeScript source in `src/`
- [Tests](../../tests/) — Unit and integration tests in `tests/`
- [Package on npm](https://www.npmjs.com/package/@hamicek/noex-logic) — `@hamicek/noex-logic`
