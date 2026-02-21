import { describe, it, expect, beforeEach } from 'vitest';
import { ExpressionEvaluator } from '../../src/expr/evaluator.js';
import { registerBuiltinOperators } from '../../src/expr/operators/index.js';
import type { EvalContext } from '../../src/expr/types.js';

describe('Aggregate operators', () => {
  let evaluator: ExpressionEvaluator;

  beforeEach(() => {
    evaluator = new ExpressionEvaluator();
    registerBuiltinOperators(evaluator);
  });

  function groupCtx(group: Record<string, unknown>[]): EvalContext {
    return {
      record: group[0] ?? {},
      vars: { $group: group },
    };
  }

  function singleCtx(record: Record<string, unknown>): EvalContext {
    return { record };
  }

  describe('$sum', () => {
    it('sums field values in a group', () => {
      const ctx = groupCtx([
        { amount: 100 },
        { amount: 200 },
        { amount: 300 },
      ]);
      expect(evaluator.evaluate({ $sum: 'amount' }, ctx)).toBe(600);
    });

    it('returns 0 for empty group', () => {
      const ctx = groupCtx([]);
      expect(evaluator.evaluate({ $sum: 'amount' }, ctx)).toBe(0);
    });

    it('ignores null/undefined values', () => {
      const ctx = groupCtx([
        { amount: 100 },
        { amount: null },
        { amount: 200 },
      ]);
      expect(evaluator.evaluate({ $sum: 'amount' }, ctx)).toBe(300);
    });

    it('works with single record (no group)', () => {
      expect(evaluator.evaluate({ $sum: 'amount' }, singleCtx({ amount: 42 }))).toBe(42);
    });

    it('handles aliased field (alias.field)', () => {
      const ctx = groupCtx([
        { debit: 100 },
        { debit: 200 },
      ]);
      expect(evaluator.evaluate({ $sum: 'je.debit' }, ctx)).toBe(300);
    });
  });

  describe('$avg', () => {
    it('calculates average', () => {
      const ctx = groupCtx([
        { rating: 4 },
        { rating: 5 },
        { rating: 3 },
      ]);
      expect(evaluator.evaluate({ $avg: 'rating' }, ctx)).toBe(4);
    });

    it('returns 0 for empty group', () => {
      const ctx = groupCtx([]);
      expect(evaluator.evaluate({ $avg: 'rating' }, ctx)).toBe(0);
    });

    it('ignores null values', () => {
      const ctx = groupCtx([
        { rating: 4 },
        { rating: null },
        { rating: 6 },
      ]);
      expect(evaluator.evaluate({ $avg: 'rating' }, ctx)).toBe(5);
    });
  });

  describe('$min', () => {
    it('returns minimum value', () => {
      const ctx = groupCtx([
        { price: 30 },
        { price: 10 },
        { price: 50 },
      ]);
      expect(evaluator.evaluate({ $min: 'price' }, ctx)).toBe(10);
    });

    it('returns undefined for empty group', () => {
      const ctx = groupCtx([]);
      expect(evaluator.evaluate({ $min: 'price' }, ctx)).toBeUndefined();
    });

    it('handles negative numbers', () => {
      const ctx = groupCtx([
        { val: -5 },
        { val: -10 },
        { val: 3 },
      ]);
      expect(evaluator.evaluate({ $min: 'val' }, ctx)).toBe(-10);
    });
  });

  describe('$max', () => {
    it('returns maximum value', () => {
      const ctx = groupCtx([
        { price: 30 },
        { price: 10 },
        { price: 50 },
      ]);
      expect(evaluator.evaluate({ $max: 'price' }, ctx)).toBe(50);
    });

    it('returns undefined for empty group', () => {
      const ctx = groupCtx([]);
      expect(evaluator.evaluate({ $max: 'price' }, ctx)).toBeUndefined();
    });
  });

  describe('$count', () => {
    it('counts all records with *', () => {
      const ctx = groupCtx([
        { id: 1 },
        { id: 2 },
        { id: 3 },
      ]);
      expect(evaluator.evaluate({ $count: '*' }, ctx)).toBe(3);
    });

    it('counts non-null values for specific field', () => {
      const ctx = groupCtx([
        { name: 'Alice' },
        { name: null },
        { name: 'Bob' },
      ]);
      expect(evaluator.evaluate({ $count: 'name' }, ctx)).toBe(2);
    });

    it('returns 0 for empty group with *', () => {
      const ctx = groupCtx([]);
      expect(evaluator.evaluate({ $count: '*' }, ctx)).toBe(0);
    });

    it('returns 1 for single record (no group)', () => {
      expect(evaluator.evaluate({ $count: '*' }, singleCtx({ id: 1 }))).toBe(1);
    });
  });
});
