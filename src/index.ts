// Expression evaluator
export type { Expression, ExpressionOperator, EvalContext, OperatorFn } from './expr/index.js';
export { ExpressionEvaluator, ExpressionError } from './expr/index.js';
export { registerBuiltinOperators } from './expr/index.js';
export type { ValidationResult } from './expr/index.js';
export { validateExpression } from './expr/index.js';

// Computed fields
export type { ComputedFieldDefinition, ComputedFieldsConfig } from './computed/index.js';
export { ComputedManager } from './computed/index.js';
export { topologicalSort, CyclicDependencyError } from './computed/index.js';

// Derived views
export type {
  DerivedViewDefinition,
  DerivedViewExplanation,
  DerivedViewInfo,
  OrderBySpec,
  CompiledViewFn,
  ViewStrategy,
} from './views/index.js';
export {
  ViewManager,
  ViewError,
  CyclicViewDependencyError,
  ViewMaterializer,
  ViewCompilationError,
  compileView,
  selectStrategy,
  SimpleViewState,
  JoinIndex,
  JoinViewState,
} from './views/index.js';

// Constraints
export type { ConstraintDefinition } from './constraints/index.js';
export {
  ConstraintManager,
  ConstraintViolationError,
} from './constraints/index.js';

// Logic Manager
export type { LogicConfig } from './types.js';
export { Logic } from './logic.js';
export { LogicPersistence } from './logic-persistence.js';

import { ExpressionEvaluator } from './expr/evaluator.js';
import { registerBuiltinOperators } from './expr/operators/index.js';

/** Create a fully configured ExpressionEvaluator with all built-in operators. */
export function createEvaluator(): ExpressionEvaluator {
  const evaluator = new ExpressionEvaluator();
  registerBuiltinOperators(evaluator);
  return evaluator;
}
