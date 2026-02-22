import type { OperatorFn, Expression } from '../types.js';
import { ExpressionError } from '../evaluator.js';

function toBool(val: unknown): boolean {
  return Boolean(val);
}

/** $and: [...conditions] → all truthy (short-circuit) */
export const $and: OperatorFn = (args, ctx, evaluate) => {
  if (!Array.isArray(args)) {
    throw new ExpressionError('$and expects an array of conditions');
  }
  for (const cond of args) {
    if (!toBool(evaluate(cond as Expression, ctx))) {
      return false;
    }
  }
  return true;
};

/** $or: [...conditions] → any truthy (short-circuit) */
export const $or: OperatorFn = (args, ctx, evaluate) => {
  if (!Array.isArray(args)) {
    throw new ExpressionError('$or expects an array of conditions');
  }
  for (const cond of args) {
    if (toBool(evaluate(cond as Expression, ctx))) {
      return true;
    }
  }
  return false;
};

/** $not: condition → !condition */
export const $not: OperatorFn = (args, ctx, evaluate) => {
  return !toBool(evaluate(args as Expression, ctx));
};

/** $cond: [condition, thenExpr, elseExpr] → if/then/else */
export const $cond: OperatorFn = (args, ctx, evaluate) => {
  if (!Array.isArray(args) || args.length < 3) {
    throw new ExpressionError('$cond expects [condition, then, else]');
  }
  const condition = toBool(evaluate(args[0] as Expression, ctx));
  return condition
    ? evaluate(args[1] as Expression, ctx)
    : evaluate(args[2] as Expression, ctx);
};
