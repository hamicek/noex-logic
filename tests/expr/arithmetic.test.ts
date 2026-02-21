import { describe, it, expect, beforeEach } from 'vitest';
import { ExpressionEvaluator } from '../../src/expr/evaluator.js';
import { registerBuiltinOperators } from '../../src/expr/operators/index.js';
import type { EvalContext } from '../../src/expr/types.js';

describe('Arithmetic operators', () => {
  let evaluator: ExpressionEvaluator;
  const ctx = (record: Record<string, unknown>): EvalContext => ({ record });

  beforeEach(() => {
    evaluator = new ExpressionEvaluator();
    registerBuiltinOperators(evaluator);
  });

  describe('$add', () => {
    it('adds two numbers', () => {
      expect(evaluator.evaluate({ $add: [3, 7] }, ctx({}))).toBe(10);
    });

    it('adds field references', () => {
      expect(evaluator.evaluate({ $add: ['$a', '$b'] }, ctx({ a: 10, b: 20 }))).toBe(30);
    });

    it('treats null as 0', () => {
      expect(evaluator.evaluate({ $add: [null, 5] }, ctx({}))).toBe(5);
    });

    it('treats undefined field as 0', () => {
      expect(evaluator.evaluate({ $add: ['$missing', 5] }, ctx({}))).toBe(5);
    });
  });

  describe('$subtract', () => {
    it('subtracts two numbers', () => {
      expect(evaluator.evaluate({ $subtract: [10, 3] }, ctx({}))).toBe(7);
    });

    it('produces negative result', () => {
      expect(evaluator.evaluate({ $subtract: [3, 10] }, ctx({}))).toBe(-7);
    });
  });

  describe('$multiply', () => {
    it('multiplies two numbers', () => {
      expect(evaluator.evaluate({ $multiply: [4, 5] }, ctx({}))).toBe(20);
    });

    it('multiplies with zero', () => {
      expect(evaluator.evaluate({ $multiply: [100, 0] }, ctx({}))).toBe(0);
    });

    it('multiplies field references', () => {
      expect(
        evaluator.evaluate({ $multiply: ['$qty', '$price'] }, ctx({ qty: 3, price: 15 })),
      ).toBe(45);
    });
  });

  describe('$divide', () => {
    it('divides two numbers', () => {
      expect(evaluator.evaluate({ $divide: [10, 2] }, ctx({}))).toBe(5);
    });

    it('produces fractional result', () => {
      expect(evaluator.evaluate({ $divide: [7, 2] }, ctx({}))).toBe(3.5);
    });

    it('returns Infinity on division by zero (positive)', () => {
      expect(evaluator.evaluate({ $divide: [5, 0] }, ctx({}))).toBe(Infinity);
    });

    it('returns -Infinity on division by zero (negative)', () => {
      expect(evaluator.evaluate({ $divide: [-5, 0] }, ctx({}))).toBe(-Infinity);
    });

    it('returns 0 on 0/0', () => {
      expect(evaluator.evaluate({ $divide: [0, 0] }, ctx({}))).toBe(0);
    });
  });

  describe('$mod', () => {
    it('returns modulo', () => {
      expect(evaluator.evaluate({ $mod: [10, 3] }, ctx({}))).toBe(1);
    });

    it('returns 0 for exact division', () => {
      expect(evaluator.evaluate({ $mod: [9, 3] }, ctx({}))).toBe(0);
    });

    it('returns 0 on mod by zero', () => {
      expect(evaluator.evaluate({ $mod: [5, 0] }, ctx({}))).toBe(0);
    });
  });

  describe('$abs', () => {
    it('returns absolute value of negative number', () => {
      expect(evaluator.evaluate({ $abs: -42 }, ctx({}))).toBe(42);
    });

    it('returns positive number as-is', () => {
      expect(evaluator.evaluate({ $abs: 42 }, ctx({}))).toBe(42);
    });

    it('returns 0 for null', () => {
      expect(evaluator.evaluate({ $abs: null }, ctx({}))).toBe(0);
    });

    it('resolves field reference', () => {
      expect(evaluator.evaluate({ $abs: '$balance' }, ctx({ balance: -150 }))).toBe(150);
    });
  });

  describe('$round', () => {
    it('rounds to integer by default', () => {
      expect(evaluator.evaluate({ $round: [3.7, 0] }, ctx({}))).toBe(4);
    });

    it('rounds to specified decimals', () => {
      expect(evaluator.evaluate({ $round: [3.14159, 2] }, ctx({}))).toBe(3.14);
    });

    it('rounds .5 up', () => {
      expect(evaluator.evaluate({ $round: [2.5, 0] }, ctx({}))).toBe(3);
    });

    it('handles single argument (no array)', () => {
      expect(evaluator.evaluate({ $round: 3.7 }, ctx({}))).toBe(4);
    });
  });

  describe('$floor', () => {
    it('floors a positive number', () => {
      expect(evaluator.evaluate({ $floor: 3.9 }, ctx({}))).toBe(3);
    });

    it('floors a negative number', () => {
      expect(evaluator.evaluate({ $floor: -2.1 }, ctx({}))).toBe(-3);
    });
  });

  describe('$ceil', () => {
    it('ceils a positive number', () => {
      expect(evaluator.evaluate({ $ceil: 3.1 }, ctx({}))).toBe(4);
    });

    it('ceils a negative number', () => {
      expect(evaluator.evaluate({ $ceil: -2.9 }, ctx({}))).toBe(-2);
    });
  });
});
