import type { OperatorFn, Expression } from '../types.js';
import { ExpressionError } from '../evaluator.js';

const MS_PER_DAY = 86_400_000;

function toDate(val: unknown): Date {
  if (val instanceof Date) return val;
  if (typeof val === 'string' || typeof val === 'number') return new Date(val);
  return new Date(NaN);
}

/** $now: true → current ISO date string */
export const $now: OperatorFn = () => {
  return new Date().toISOString();
};

/** $year: dateValue → year number */
export const $year: OperatorFn = (args, ctx, evaluate) => {
  const d = toDate(evaluate(args as Expression, ctx));
  return Number.isNaN(d.getTime()) ? null : d.getFullYear();
};

/** $month: dateValue → month (1-12) */
export const $month: OperatorFn = (args, ctx, evaluate) => {
  const d = toDate(evaluate(args as Expression, ctx));
  return Number.isNaN(d.getTime()) ? null : d.getMonth() + 1;
};

/** $day: dateValue → day of month (1-31) */
export const $day: OperatorFn = (args, ctx, evaluate) => {
  const d = toDate(evaluate(args as Expression, ctx));
  return Number.isNaN(d.getTime()) ? null : d.getDate();
};

/** $daysBetween: [dateA, dateB] → number of days between A and B (B - A) */
export const $daysBetween: OperatorFn = (args, ctx, evaluate) => {
  if (!Array.isArray(args) || args.length < 2) {
    throw new ExpressionError('$daysBetween expects [dateA, dateB]');
  }
  const a = toDate(evaluate(args[0] as Expression, ctx));
  const b = toDate(evaluate(args[1] as Expression, ctx));
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  return Math.floor((b.getTime() - a.getTime()) / MS_PER_DAY);
};

/** $dateAdd: [date, amount, unit] → ISO string of date + amount*unit */
export const $dateAdd: OperatorFn = (args, ctx, evaluate) => {
  if (!Array.isArray(args) || args.length < 3) {
    throw new ExpressionError('$dateAdd expects [date, amount, unit]');
  }
  const d = toDate(evaluate(args[0] as Expression, ctx));
  const amount = Number(evaluate(args[1] as Expression, ctx));
  const unit = String(evaluate(args[2] as Expression, ctx));

  if (Number.isNaN(d.getTime())) return null;

  const result = new Date(d.getTime());

  switch (unit) {
    case 'day':
      result.setDate(result.getDate() + amount);
      break;
    case 'month':
      result.setMonth(result.getMonth() + amount);
      break;
    case 'year':
      result.setFullYear(result.getFullYear() + amount);
      break;
    case 'hour':
      result.setHours(result.getHours() + amount);
      break;
    case 'minute':
      result.setMinutes(result.getMinutes() + amount);
      break;
    default:
      throw new ExpressionError(`$dateAdd: unknown unit "${unit}" (supported: day, month, year, hour, minute)`);
  }

  return result.toISOString();
};
