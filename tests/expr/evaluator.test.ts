import { describe, it, expect, beforeEach } from 'vitest';
import { ExpressionEvaluator, ExpressionError } from '../../src/expr/evaluator.js';
import { registerBuiltinOperators } from '../../src/expr/operators/index.js';
import type { EvalContext, Expression } from '../../src/expr/types.js';

describe('ExpressionEvaluator', () => {
  let evaluator: ExpressionEvaluator;

  beforeEach(() => {
    evaluator = new ExpressionEvaluator();
    registerBuiltinOperators(evaluator);
  });

  describe('literals', () => {
    it('returns number literal as-is', () => {
      expect(evaluator.evaluate(42, ctx({}))).toBe(42);
    });

    it('returns negative number', () => {
      expect(evaluator.evaluate(-5, ctx({}))).toBe(-5);
    });

    it('returns zero', () => {
      expect(evaluator.evaluate(0, ctx({}))).toBe(0);
    });

    it('returns boolean true', () => {
      expect(evaluator.evaluate(true, ctx({}))).toBe(true);
    });

    it('returns boolean false', () => {
      expect(evaluator.evaluate(false, ctx({}))).toBe(false);
    });

    it('returns null', () => {
      expect(evaluator.evaluate(null, ctx({}))).toBeNull();
    });

    it('returns string literal (no $ prefix)', () => {
      expect(evaluator.evaluate('hello', ctx({}))).toBe('hello');
    });

    it('returns empty string', () => {
      expect(evaluator.evaluate('', ctx({}))).toBe('');
    });
  });

  describe('field references', () => {
    it('resolves simple field reference', () => {
      expect(evaluator.evaluate('$name', ctx({ name: 'Alice' }))).toBe('Alice');
    });

    it('resolves numeric field', () => {
      expect(evaluator.evaluate('$price', ctx({ price: 99.5 }))).toBe(99.5);
    });

    it('returns undefined for non-existent field', () => {
      expect(evaluator.evaluate('$missing', ctx({ name: 'Alice' }))).toBeUndefined();
    });

    it('resolves dot-path field reference', () => {
      expect(
        evaluator.evaluate('$address.city', ctx({ address: { city: 'Prague' } })),
      ).toBe('Prague');
    });

    it('resolves deeply nested dot-path', () => {
      expect(
        evaluator.evaluate('$a.b.c', ctx({ a: { b: { c: 42 } } })),
      ).toBe(42);
    });

    it('returns undefined for broken dot-path (intermediate null)', () => {
      expect(evaluator.evaluate('$a.b.c', ctx({ a: null }))).toBeUndefined();
    });

    it('returns undefined for broken dot-path (intermediate missing)', () => {
      expect(evaluator.evaluate('$a.b.c', ctx({}))).toBeUndefined();
    });

    it('resolves field from vars when present', () => {
      const context: EvalContext = {
        record: { x: 1 },
        vars: { x: 99 },
      };
      expect(evaluator.evaluate('$x', context)).toBe(99);
    });
  });

  describe('operator dispatch', () => {
    it('evaluates a simple operator', () => {
      expect(evaluator.evaluate({ $add: [1, 2] }, ctx({}))).toBe(3);
    });

    it('throws on unknown operator', () => {
      expect(() => evaluator.evaluate({ $unknown: 1 } as Expression, ctx({}))).toThrow(
        ExpressionError,
      );
    });

    it('throws on multiple operator keys', () => {
      expect(() =>
        evaluator.evaluate({ $add: [1, 2], $subtract: [3, 1] } as unknown as Expression, ctx({})),
      ).toThrow('exactly one');
    });

    it('throws on object with no operator key', () => {
      expect(() =>
        evaluator.evaluate({} as Expression, ctx({})),
      ).toThrow('exactly one $-prefixed key, got 0');
    });
  });

  describe('nested expressions', () => {
    it('evaluates nested operators', () => {
      // (2 + 3) * 4 = 20
      const expr: Expression = { $multiply: [{ $add: [2, 3] }, 4] };
      expect(evaluator.evaluate(expr, ctx({}))).toBe(20);
    });

    it('evaluates deeply nested expression with field refs', () => {
      // if price > 100 then price * 0.9 else price
      const expr: Expression = {
        $cond: [
          { $gt: ['$price', 100] },
          { $multiply: ['$price', 0.9] },
          '$price',
        ],
      };
      expect(evaluator.evaluate(expr, ctx({ price: 200 }))).toBeCloseTo(180);
      expect(evaluator.evaluate(expr, ctx({ price: 50 }))).toBe(50);
    });

    it('complex business expression: total with discount and tax', () => {
      // total = qty * unitPrice * (1 - discount) * (1 + taxRate)
      const expr: Expression = {
        $multiply: [
          { $multiply: ['$qty', '$unitPrice'] },
          { $multiply: [
            { $subtract: [1, '$discount'] },
            { $add: [1, '$taxRate'] },
          ]},
        ],
      };
      const record = { qty: 10, unitPrice: 100, discount: 0.1, taxRate: 0.21 };
      // 10 * 100 * 0.9 * 1.21 = 1089
      expect(evaluator.evaluate(expr, ctx(record))).toBeCloseTo(1089);
    });
  });

  describe('operator registration', () => {
    it('hasOperator returns true for registered operator', () => {
      expect(evaluator.hasOperator('$add')).toBe(true);
    });

    it('hasOperator returns false for unregistered operator', () => {
      expect(evaluator.hasOperator('$foobar')).toBe(false);
    });

    it('operatorNames includes all built-in operators', () => {
      const names = evaluator.operatorNames;
      expect(names.has('$add')).toBe(true);
      expect(names.has('$eq')).toBe(true);
      expect(names.has('$and')).toBe(true);
      expect(names.has('$concat')).toBe(true);
      expect(names.has('$now')).toBe(true);
      expect(names.has('$sum')).toBe(true);
    });

    it('allows registering a custom operator', () => {
      evaluator.registerOperator('$double', (args, _ctx, evaluate) => {
        const val = Number(evaluate(args as Expression, _ctx));
        return val * 2;
      });
      expect(evaluator.evaluate({ $double: 5 }, ctx({}))).toBe(10);
    });
  });
});

function ctx(record: Record<string, unknown>): EvalContext {
  return { record };
}
