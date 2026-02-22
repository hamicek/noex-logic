import type { OperatorFn, Expression, EvalContext } from '../types.js';
import { ExpressionError } from '../evaluator.js';

function toNumber(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const n = Number(val);
  return Number.isNaN(n) ? 0 : n;
}

type EvalFn = (expr: Expression, ctx: EvalContext) => unknown;

function evalPair(args: unknown, ctx: EvalContext, evaluate: EvalFn): [number, number] {
  if (!Array.isArray(args) || args.length < 2) {
    throw new ExpressionError('Expected an array of [a, b]');
  }
  return [
    toNumber(evaluate(args[0] as Expression, ctx)),
    toNumber(evaluate(args[1] as Expression, ctx)),
  ];
}

/** $add: [a, b] → a + b */
export const $add: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  return a + b;
};

/** $subtract: [a, b] → a - b */
export const $subtract: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  return a - b;
};

/** $multiply: [a, b] → a * b */
export const $multiply: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  return a * b;
};

/** $divide: [a, b] → a / b (division by zero → Infinity) */
export const $divide: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  if (b === 0) return a === 0 ? 0 : a > 0 ? Infinity : -Infinity;
  return a / b;
};

/** $mod: [a, b] → a % b */
export const $mod: OperatorFn = (args, ctx, evaluate) => {
  const [a, b] = evalPair(args, ctx, evaluate);
  if (b === 0) return 0;
  return a % b;
};

/** $abs: a → |a| */
export const $abs: OperatorFn = (args, ctx, evaluate) => {
  const val = toNumber(evaluate(args as Expression, ctx));
  return Math.abs(val);
};

/** $round: [a, decimals?] → round(a, decimals) */
export const $round: OperatorFn = (args, ctx, evaluate) => {
  if (!Array.isArray(args)) {
    return Math.round(toNumber(evaluate(args as Expression, ctx)));
  }
  const val = toNumber(evaluate(args[0] as Expression, ctx));
  const decimals = args.length >= 2 ? toNumber(evaluate(args[1] as Expression, ctx)) : 0;
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
};

/** $floor: a → floor(a) */
export const $floor: OperatorFn = (args, ctx, evaluate) => {
  const val = toNumber(evaluate(args as Expression, ctx));
  return Math.floor(val);
};

/** $ceil: a → ceil(a) */
export const $ceil: OperatorFn = (args, ctx, evaluate) => {
  const val = toNumber(evaluate(args as Expression, ctx));
  return Math.ceil(val);
};
