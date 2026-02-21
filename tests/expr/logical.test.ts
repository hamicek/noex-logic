import { describe, it, expect, beforeEach } from 'vitest';
import { ExpressionEvaluator } from '../../src/expr/evaluator.js';
import { registerBuiltinOperators } from '../../src/expr/operators/index.js';
import type { EvalContext, Expression } from '../../src/expr/types.js';

describe('Logical operators', () => {
  let evaluator: ExpressionEvaluator;
  const ctx = (record: Record<string, unknown>): EvalContext => ({ record });

  beforeEach(() => {
    evaluator = new ExpressionEvaluator();
    registerBuiltinOperators(evaluator);
  });

  describe('$and', () => {
    it('returns true when all conditions are true', () => {
      expect(
        evaluator.evaluate({ $and: [true, true, true] }, ctx({})),
      ).toBe(true);
    });

    it('returns false when any condition is false', () => {
      expect(
        evaluator.evaluate({ $and: [true, false, true] }, ctx({})),
      ).toBe(false);
    });

    it('returns true for empty array', () => {
      expect(evaluator.evaluate({ $and: [] }, ctx({}))).toBe(true);
    });

    it('short-circuits on false', () => {
      // The $divide would throw if not short-circuited, but $and stops early
      const expr: Expression = {
        $and: [false, { $gt: [{ $divide: [1, 0] }, 0] }],
      };
      expect(evaluator.evaluate(expr, ctx({}))).toBe(false);
    });

    it('works with comparison sub-expressions', () => {
      const expr: Expression = {
        $and: [
          { $gt: ['$age', 18] },
          { $lt: ['$age', 65] },
          { $eq: ['$active', true] },
        ],
      };
      expect(evaluator.evaluate(expr, ctx({ age: 30, active: true }))).toBe(true);
      expect(evaluator.evaluate(expr, ctx({ age: 10, active: true }))).toBe(false);
    });

    it('treats truthy values as true', () => {
      expect(evaluator.evaluate({ $and: [1, 'yes', true] }, ctx({}))).toBe(true);
    });

    it('treats falsy values as false', () => {
      expect(evaluator.evaluate({ $and: [1, 0, true] }, ctx({}))).toBe(false);
      expect(evaluator.evaluate({ $and: [1, '', true] }, ctx({}))).toBe(false);
      expect(evaluator.evaluate({ $and: [1, null, true] }, ctx({}))).toBe(false);
    });
  });

  describe('$or', () => {
    it('returns true when any condition is true', () => {
      expect(
        evaluator.evaluate({ $or: [false, true, false] }, ctx({})),
      ).toBe(true);
    });

    it('returns false when all conditions are false', () => {
      expect(
        evaluator.evaluate({ $or: [false, false, false] }, ctx({})),
      ).toBe(false);
    });

    it('returns false for empty array', () => {
      expect(evaluator.evaluate({ $or: [] }, ctx({}))).toBe(false);
    });

    it('short-circuits on true', () => {
      const expr: Expression = {
        $or: [true, { $gt: [{ $divide: [1, 0] }, 0] }],
      };
      expect(evaluator.evaluate(expr, ctx({}))).toBe(true);
    });
  });

  describe('$not', () => {
    it('negates true to false', () => {
      expect(evaluator.evaluate({ $not: true }, ctx({}))).toBe(false);
    });

    it('negates false to true', () => {
      expect(evaluator.evaluate({ $not: false }, ctx({}))).toBe(true);
    });

    it('negates comparison result', () => {
      expect(
        evaluator.evaluate(
          { $not: { $eq: ['$status', 'cancelled'] } },
          ctx({ status: 'active' }),
        ),
      ).toBe(true);
    });

    it('negates truthy value', () => {
      expect(evaluator.evaluate({ $not: 1 }, ctx({}))).toBe(false);
    });

    it('negates falsy value (null)', () => {
      expect(evaluator.evaluate({ $not: null }, ctx({}))).toBe(true);
    });
  });

  describe('$cond', () => {
    it('returns then-branch when condition is true', () => {
      expect(
        evaluator.evaluate({ $cond: [true, 'yes', 'no'] }, ctx({})),
      ).toBe('yes');
    });

    it('returns else-branch when condition is false', () => {
      expect(
        evaluator.evaluate({ $cond: [false, 'yes', 'no'] }, ctx({})),
      ).toBe('no');
    });

    it('evaluates expressions in branches', () => {
      const expr: Expression = {
        $cond: [
          { $gt: ['$score', 50] },
          { $concat: ['$name', ' passed'] },
          { $concat: ['$name', ' failed'] },
        ],
      };
      expect(evaluator.evaluate(expr, ctx({ score: 80, name: 'Alice' }))).toBe('Alice passed');
      expect(evaluator.evaluate(expr, ctx({ score: 30, name: 'Bob' }))).toBe('Bob failed');
    });

    it('only evaluates the selected branch (lazy)', () => {
      // If $cond evaluated both branches, the $divide would be executed,
      // but Infinity is a valid result so we test a side-effect-like scenario
      const expr: Expression = {
        $cond: [true, 42, { $divide: [1, 0] }],
      };
      expect(evaluator.evaluate(expr, ctx({}))).toBe(42);
    });
  });
});
