import { describe, it, expect, beforeEach } from 'vitest';
import { ExpressionEvaluator } from '../../src/expr/evaluator.js';
import { registerBuiltinOperators } from '../../src/expr/operators/index.js';
import type { EvalContext } from '../../src/expr/types.js';

describe('Date operators', () => {
  let evaluator: ExpressionEvaluator;
  const ctx = (record: Record<string, unknown>): EvalContext => ({ record });

  beforeEach(() => {
    evaluator = new ExpressionEvaluator();
    registerBuiltinOperators(evaluator);
  });

  describe('$now', () => {
    it('returns current ISO date string', () => {
      const result = evaluator.evaluate({ $now: true }, ctx({}));
      expect(typeof result).toBe('string');
      expect(() => new Date(result as string)).not.toThrow();
      // Should be close to now (within 1 second)
      const diff = Math.abs(Date.now() - new Date(result as string).getTime());
      expect(diff).toBeLessThan(1000);
    });
  });

  describe('$year', () => {
    it('extracts year from ISO string', () => {
      expect(
        evaluator.evaluate({ $year: '2024-06-15T10:30:00Z' }, ctx({})),
      ).toBe(2024);
    });

    it('extracts year from field', () => {
      expect(
        evaluator.evaluate(
          { $year: '$createdAt' },
          ctx({ createdAt: '2023-01-01T00:00:00Z' }),
        ),
      ).toBe(2023);
    });

    it('returns null for invalid date', () => {
      expect(evaluator.evaluate({ $year: 'not-a-date' }, ctx({}))).toBeNull();
    });

    it('returns null for null', () => {
      expect(evaluator.evaluate({ $year: null }, ctx({}))).toBeNull();
    });
  });

  describe('$month', () => {
    it('extracts month (1-12)', () => {
      expect(
        evaluator.evaluate({ $month: '2024-06-15T10:30:00Z' }, ctx({})),
      ).toBe(6);
    });

    it('returns 1 for January', () => {
      expect(
        evaluator.evaluate({ $month: '2024-01-15T00:00:00Z' }, ctx({})),
      ).toBe(1);
    });

    it('returns 12 for December', () => {
      expect(
        evaluator.evaluate({ $month: '2024-12-25T00:00:00Z' }, ctx({})),
      ).toBe(12);
    });
  });

  describe('$day', () => {
    it('extracts day of month', () => {
      expect(
        evaluator.evaluate({ $day: '2024-06-15T10:30:00Z' }, ctx({})),
      ).toBe(15);
    });

    it('returns 1 for first day', () => {
      expect(
        evaluator.evaluate({ $day: '2024-01-01T00:00:00Z' }, ctx({})),
      ).toBe(1);
    });
  });

  describe('$daysBetween', () => {
    it('calculates days between two dates', () => {
      expect(
        evaluator.evaluate(
          { $daysBetween: ['2024-01-01T00:00:00Z', '2024-01-31T00:00:00Z'] },
          ctx({}),
        ),
      ).toBe(30);
    });

    it('returns negative for reversed dates', () => {
      expect(
        evaluator.evaluate(
          { $daysBetween: ['2024-01-31T00:00:00Z', '2024-01-01T00:00:00Z'] },
          ctx({}),
        ),
      ).toBe(-30);
    });

    it('returns 0 for same date', () => {
      expect(
        evaluator.evaluate(
          { $daysBetween: ['2024-06-15T00:00:00Z', '2024-06-15T12:00:00Z'] },
          ctx({}),
        ),
      ).toBe(0);
    });

    it('works with field references', () => {
      expect(
        evaluator.evaluate(
          { $daysBetween: ['$issued', '$due'] },
          ctx({ issued: '2024-01-01T00:00:00Z', due: '2024-02-01T00:00:00Z' }),
        ),
      ).toBe(31);
    });

    it('returns null for invalid date', () => {
      expect(
        evaluator.evaluate({ $daysBetween: ['not-a-date', '2024-01-01'] }, ctx({})),
      ).toBeNull();
    });
  });

  describe('$dateAdd', () => {
    it('adds days', () => {
      const result = evaluator.evaluate(
        { $dateAdd: ['2024-01-01T00:00:00Z', 30, 'day'] },
        ctx({}),
      ) as string;
      expect(new Date(result).getDate()).toBe(31);
      expect(new Date(result).getMonth()).toBe(0); // January
    });

    it('adds months', () => {
      const result = evaluator.evaluate(
        { $dateAdd: ['2024-01-15T00:00:00Z', 2, 'month'] },
        ctx({}),
      ) as string;
      expect(new Date(result).getMonth()).toBe(2); // March
    });

    it('adds years', () => {
      const result = evaluator.evaluate(
        { $dateAdd: ['2024-06-15T00:00:00Z', 1, 'year'] },
        ctx({}),
      ) as string;
      expect(new Date(result).getFullYear()).toBe(2025);
    });

    it('adds hours', () => {
      const result = evaluator.evaluate(
        { $dateAdd: ['2024-01-01T10:00:00Z', 5, 'hour'] },
        ctx({}),
      ) as string;
      expect(new Date(result).getUTCHours()).toBe(15);
    });

    it('adds minutes', () => {
      const result = evaluator.evaluate(
        { $dateAdd: ['2024-01-01T10:00:00Z', 30, 'minute'] },
        ctx({}),
      ) as string;
      expect(new Date(result).getUTCMinutes()).toBe(30);
    });

    it('subtracts with negative amount', () => {
      const result = evaluator.evaluate(
        { $dateAdd: ['2024-06-15T00:00:00Z', -15, 'day'] },
        ctx({}),
      ) as string;
      expect(new Date(result).getDate()).toBe(31);
      expect(new Date(result).getMonth()).toBe(4); // May
    });

    it('returns null for invalid date', () => {
      expect(
        evaluator.evaluate({ $dateAdd: ['not-a-date', 1, 'day'] }, ctx({})),
      ).toBeNull();
    });

    it('throws for unknown unit', () => {
      expect(() =>
        evaluator.evaluate({ $dateAdd: ['2024-01-01T00:00:00Z', 1, 'week'] }, ctx({})),
      ).toThrow('unknown unit');
    });

    it('works with field references', () => {
      const result = evaluator.evaluate(
        { $dateAdd: ['$issued', 30, 'day'] },
        ctx({ issued: '2024-01-01T00:00:00Z' }),
      ) as string;
      expect(typeof result).toBe('string');
      expect(new Date(result).getDate()).toBe(31);
    });
  });
});
