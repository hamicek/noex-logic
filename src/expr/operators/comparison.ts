import type { OperatorFn, Expression, EvalContext } from '../types.js';
import { ExpressionError } from '../evaluator.js';

type EvalFn = (expr: Expression, ctx: EvalContext) => unknown;

function evalPair(args: unknown, ctx: EvalContext, evaluate: EvalFn): [unknown, unknown] {
  if (!Array.isArray(args) || args.length < 2) {
    throw new ExpressionError('Expected an array of [a, b]');
  }
  return [
    evaluate(args[0] as Expression, ctx),
    evaluate(args[1] as Expression, ctx),
  ];
}

/** $eq: [a, b] → a === b (strict equality) */
export const $eq: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  return a === b;
};

/** $neq: [a, b] → a !== b */
export const $neq: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  return a !== b;
};

/** $gt: [a, b] → a > b */
export const $gt: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  return Number(a) > Number(b);
};

/** $gte: [a, b] → a >= b */
export const $gte: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  return Number(a) >= Number(b);
};

/** $lt: [a, b] → a < b */
export const $lt: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  return Number(a) < Number(b);
};

/** $lte: [a, b] → a <= b */
export const $lte: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  return Number(a) <= Number(b);
};

/** $between: [value, min, max] → min <= value <= max */
export const $between: OperatorFn = (args, ctx, evaluate) => {
  if (!Array.isArray(args) || args.length < 3) {
    throw new ExpressionError('Expected an array of [value, min, max]');
  }
  const val = Number(evaluate(args[0] as Expression, ctx));
  const min = Number(evaluate(args[1] as Expression, ctx));
  const max = Number(evaluate(args[2] as Expression, ctx));
  return val >= min && val <= max;
};

/** $in: [value, [...options]] → options.includes(value) */
export const $in: OperatorFn = (args, ctx, evaluate) => {
  if (!Array.isArray(args) || args.length < 2) {
    throw new ExpressionError('Expected an array of [value, [...options]]');
  }
  const val = evaluate(args[0] as Expression, ctx);
  const rawList = args[1];
  if (!Array.isArray(rawList)) {
    throw new ExpressionError('$in second argument must be an array');
  }
  const list = rawList.map((item) => evaluate(item as Expression, ctx));
  return list.includes(val);
};
