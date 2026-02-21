import { describe, it, expect, beforeEach } from 'vitest';
import { ExpressionEvaluator } from '../../src/expr/evaluator.js';
import { registerBuiltinOperators } from '../../src/expr/operators/index.js';
import type { EvalContext } from '../../src/expr/types.js';

describe('Comparison operators', () => {
  let evaluator: ExpressionEvaluator;
  const ctx = (record: Record<string, unknown>): EvalContext => ({ record });

  beforeEach(() => {
    evaluator = new ExpressionEvaluator();
    registerBuiltinOperators(evaluator);
  });

  describe('$eq', () => {
    it('returns true for equal numbers', () => {
      expect(evaluator.evaluate({ $eq: [5, 5] }, ctx({}))).toBe(true);
    });

    it('returns false for different numbers', () => {
      expect(evaluator.evaluate({ $eq: [5, 6] }, ctx({}))).toBe(false);
    });

    it('returns true for equal strings', () => {
      expect(evaluator.evaluate({ $eq: ['$status', 'paid'] }, ctx({ status: 'paid' }))).toBe(true);
    });

    it('returns false for different strings', () => {
      expect(evaluator.evaluate({ $eq: ['$status', 'paid'] }, ctx({ status: 'pending' }))).toBe(false);
    });

    it('uses strict equality (no type coercion)', () => {
      expect(evaluator.evaluate({ $eq: [0, null] }, ctx({}))).toBe(false);
    });

    it('null equals null', () => {
      expect(evaluator.evaluate({ $eq: [null, null] }, ctx({}))).toBe(true);
    });
  });

  describe('$neq', () => {
    it('returns true for different values', () => {
      expect(evaluator.evaluate({ $neq: [1, 2] }, ctx({}))).toBe(true);
    });

    it('returns false for same values', () => {
      expect(evaluator.evaluate({ $neq: [1, 1] }, ctx({}))).toBe(false);
    });
  });

  describe('$gt', () => {
    it('returns true when a > b', () => {
      expect(evaluator.evaluate({ $gt: [10, 5] }, ctx({}))).toBe(true);
    });

    it('returns false when a === b', () => {
      expect(evaluator.evaluate({ $gt: [5, 5] }, ctx({}))).toBe(false);
    });

    it('returns false when a < b', () => {
      expect(evaluator.evaluate({ $gt: [3, 5] }, ctx({}))).toBe(false);
    });

    it('compares field references', () => {
      expect(evaluator.evaluate({ $gt: ['$amount', 1000] }, ctx({ amount: 1500 }))).toBe(true);
    });
  });

  describe('$gte', () => {
    it('returns true when a > b', () => {
      expect(evaluator.evaluate({ $gte: [10, 5] }, ctx({}))).toBe(true);
    });

    it('returns true when a === b', () => {
      expect(evaluator.evaluate({ $gte: [5, 5] }, ctx({}))).toBe(true);
    });

    it('returns false when a < b', () => {
      expect(evaluator.evaluate({ $gte: [3, 5] }, ctx({}))).toBe(false);
    });
  });

  describe('$lt', () => {
    it('returns true when a < b', () => {
      expect(evaluator.evaluate({ $lt: [3, 5] }, ctx({}))).toBe(true);
    });

    it('returns false when a >= b', () => {
      expect(evaluator.evaluate({ $lt: [5, 5] }, ctx({}))).toBe(false);
    });
  });

  describe('$lte', () => {
    it('returns true when a <= b', () => {
      expect(evaluator.evaluate({ $lte: [5, 5] }, ctx({}))).toBe(true);
    });

    it('returns false when a > b', () => {
      expect(evaluator.evaluate({ $lte: [6, 5] }, ctx({}))).toBe(false);
    });
  });

  describe('$between', () => {
    it('returns true when value is in range', () => {
      expect(evaluator.evaluate({ $between: [5, 1, 10] }, ctx({}))).toBe(true);
    });

    it('returns true when value equals min', () => {
      expect(evaluator.evaluate({ $between: [1, 1, 10] }, ctx({}))).toBe(true);
    });

    it('returns true when value equals max', () => {
      expect(evaluator.evaluate({ $between: [10, 1, 10] }, ctx({}))).toBe(true);
    });

    it('returns false when value is below min', () => {
      expect(evaluator.evaluate({ $between: [0, 1, 10] }, ctx({}))).toBe(false);
    });

    it('returns false when value is above max', () => {
      expect(evaluator.evaluate({ $between: [11, 1, 10] }, ctx({}))).toBe(false);
    });

    it('works with field references', () => {
      expect(
        evaluator.evaluate({ $between: ['$age', 18, 65] }, ctx({ age: 30 })),
      ).toBe(true);
    });
  });

  describe('$in', () => {
    it('returns true when value is in the list', () => {
      expect(
        evaluator.evaluate(
          { $in: ['$status', ['paid', 'shipped', 'delivered']] },
          ctx({ status: 'shipped' }),
        ),
      ).toBe(true);
    });

    it('returns false when value is not in the list', () => {
      expect(
        evaluator.evaluate(
          { $in: ['$status', ['paid', 'shipped']] },
          ctx({ status: 'cancelled' }),
        ),
      ).toBe(false);
    });

    it('works with number lists', () => {
      expect(evaluator.evaluate({ $in: [2, [1, 2, 3]] }, ctx({}))).toBe(true);
    });

    it('returns false for empty list', () => {
      expect(evaluator.evaluate({ $in: [1, []] }, ctx({}))).toBe(false);
    });
  });
});
