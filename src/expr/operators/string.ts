import type { OperatorFn, Expression } from '../types.js';
import { ExpressionError } from '../evaluator.js';

function toString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val);
}

/** $concat: [...parts] → concatenation of all parts as strings */
export const $concat: OperatorFn = (args, ctx, evaluate) => {
  if (!Array.isArray(args)) {
    throw new ExpressionError('$concat expects an array of parts');
  }
  return args.map((part) => toString(evaluate(part as Expression, ctx))).join('');
};

/** $upper: value → STRING.toUpperCase() */
export const $upper: OperatorFn = (args, ctx, evaluate) => {
  return toString(evaluate(args as Expression, ctx)).toUpperCase();
};

/** $lower: value → string.toLowerCase() */
export const $lower: OperatorFn = (args, ctx, evaluate) => {
  return toString(evaluate(args as Expression, ctx)).toLowerCase();
};

/** $length: value → string length */
export const $length: OperatorFn = (args, ctx, evaluate) => {
  return toString(evaluate(args as Expression, ctx)).length;
};

/** $trim: value → string.trim() */
export const $trim: OperatorFn = (args, ctx, evaluate) => {
  return toString(evaluate(args as Expression, ctx)).trim();
};

/** $substring: [value, start, length?] → substring */
export const $substring: OperatorFn = (args, ctx, evaluate) => {
  if (!Array.isArray(args) || args.length < 2) {
    throw new ExpressionError('$substring expects [string, start, length?]');
  }
  const str = toString(evaluate(args[0] as Expression, ctx));
  const start = Number(evaluate(args[1] as Expression, ctx));
  if (args.length >= 3) {
    const len = Number(evaluate(args[2] as Expression, ctx));
    return str.substring(start, start + len);
  }
  return str.substring(start);
};
