import { describe, it, expect } from 'vitest';
import { validateExpression } from '../../src/expr/validator.js';
import type { Expression } from '../../src/expr/types.js';

describe('validateExpression', () => {
  describe('valid expressions', () => {
    it('validates number literal', () => {
      const result = validateExpression(42);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('validates string literal', () => {
      const result = validateExpression('hello');
      expect(result.valid).toBe(true);
    });

    it('validates boolean literal', () => {
      expect(validateExpression(true).valid).toBe(true);
      expect(validateExpression(false).valid).toBe(true);
    });

    it('validates null literal', () => {
      expect(validateExpression(null).valid).toBe(true);
    });

    it('validates field reference', () => {
      const result = validateExpression('$name');
      expect(result.valid).toBe(true);
      expect(result.referencedFields.has('name')).toBe(true);
    });

    it('validates dot-path field reference', () => {
      const result = validateExpression('$address.city');
      expect(result.valid).toBe(true);
      expect(result.referencedFields.has('address.city')).toBe(true);
    });

    it('validates simple operator', () => {
      const result = validateExpression({ $add: [1, 2] });
      expect(result.valid).toBe(true);
    });

    it('validates nested operators', () => {
      const result = validateExpression({
        $multiply: [{ $add: ['$price', '$tax'] }, '$qty'],
      });
      expect(result.valid).toBe(true);
      expect(result.referencedFields).toEqual(new Set(['price', 'tax', 'qty']));
    });

    it('validates $cond expression', () => {
      const result = validateExpression({
        $cond: [{ $gt: ['$age', 18] }, 'adult', 'minor'],
      });
      expect(result.valid).toBe(true);
    });

    it('validates $and with comparisons', () => {
      const result = validateExpression({
        $and: [
          { $gt: ['$a', 0] },
          { $lt: ['$a', 100] },
        ],
      });
      expect(result.valid).toBe(true);
    });

    it('validates $concat', () => {
      const result = validateExpression({
        $concat: ['$first', ' ', '$last'],
      });
      expect(result.valid).toBe(true);
    });

    it('validates $now', () => {
      const result = validateExpression({ $now: true });
      expect(result.valid).toBe(true);
    });

    it('validates aggregate operator', () => {
      const result = validateExpression({ $sum: '$amount' });
      expect(result.valid).toBe(true);
    });

    it('validates $in with array', () => {
      const result = validateExpression({
        $in: ['$status', ['paid', 'shipped']],
      });
      expect(result.valid).toBe(true);
    });

    it('validates $round with both forms', () => {
      expect(validateExpression({ $round: [3.14, 2] }).valid).toBe(true);
      expect(validateExpression({ $round: 3.14 } as Expression).valid).toBe(true);
    });
  });

  describe('invalid expressions', () => {
    it('rejects unknown operator', () => {
      const result = validateExpression({ $foobar: 1 } as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Unknown operator: $foobar');
    });

    it('rejects empty field reference', () => {
      const result = validateExpression('$');
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('Empty field reference');
    });

    it('rejects object with no operator key', () => {
      const result = validateExpression({} as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('no operator');
    });

    it('rejects object with multiple operator keys', () => {
      const result = validateExpression({
        $add: [1, 2],
        $subtract: [3, 1],
      } as unknown as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('exactly one');
    });

    it('rejects $add with non-array argument', () => {
      const result = validateExpression({ $add: 5 } as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('$add');
    });

    it('rejects $add with too few elements', () => {
      const result = validateExpression({ $add: [1] } as Expression);
      expect(result.valid).toBe(false);
    });

    it('rejects $cond with too few elements', () => {
      const result = validateExpression({ $cond: [true, 'yes'] } as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('3 elements');
    });

    it('rejects $and with non-array', () => {
      const result = validateExpression({ $and: true } as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('array');
    });

    it('rejects $abs with array argument', () => {
      const result = validateExpression({ $abs: [1, 2] } as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('single expression');
    });

    it('rejects non-operator keys in expression object', () => {
      const result = validateExpression({ $add: [1, 2], foo: 'bar' } as unknown as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('non-operator keys');
    });
  });

  describe('depth limit', () => {
    it('rejects deeply nested expressions beyond max depth', () => {
      // Build a chain of nested $abs operators 55 levels deep
      let expr: Expression = 1;
      for (let i = 0; i < 55; i++) {
        expr = { $abs: expr };
      }
      const result = validateExpression(expr);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('depth');
    });

    it('accepts expression at exactly the max depth', () => {
      let expr: Expression = 1;
      for (let i = 0; i < 49; i++) {
        expr = { $abs: expr };
      }
      const result = validateExpression(expr);
      expect(result.valid).toBe(true);
    });

    it('respects custom max depth', () => {
      let expr: Expression = 1;
      for (let i = 0; i < 5; i++) {
        expr = { $abs: expr };
      }
      const result = validateExpression(expr, 3);
      expect(result.valid).toBe(false);
    });
  });

  describe('width limit', () => {
    it('rejects $concat with more arguments than max width', () => {
      const args = Array.from({ length: 1001 }, (_, i) => `item${i}`);
      const result = validateExpression({ $concat: args } as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('too many arguments');
      expect(result.errors[0]).toContain('1001');
    });

    it('rejects $or with more arguments than max width', () => {
      const args = Array.from({ length: 1001 }, () => true);
      const result = validateExpression({ $or: args } as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('too many arguments');
    });

    it('accepts expression at exactly the max width', () => {
      const args = Array.from({ length: 1000 }, (_, i) => `item${i}`);
      const result = validateExpression({ $concat: args } as Expression);
      expect(result.valid).toBe(true);
    });

    it('respects custom max width', () => {
      const args = Array.from({ length: 5 }, (_, i) => `item${i}`);
      const result = validateExpression({ $concat: args } as Expression, 50, 3);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('too many arguments');
      expect(result.errors[0]).toContain('5');
      expect(result.errors[0]).toContain('max 3');
    });

    it('rejects $in with too many values in the list', () => {
      const values = Array.from({ length: 1001 }, (_, i) => i);
      const result = validateExpression({ $in: ['$status', values] } as Expression);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('too many arguments');
    });
  });

  describe('referenced fields', () => {
    it('collects all field references', () => {
      const result = validateExpression({
        $add: [
          { $multiply: ['$qty', '$unitPrice'] },
          '$shipping',
        ],
      });
      expect(result.referencedFields).toEqual(new Set(['qty', 'unitPrice', 'shipping']));
    });

    it('de-duplicates field references', () => {
      const result = validateExpression({
        $add: ['$price', '$price'],
      });
      expect(result.referencedFields.size).toBe(1);
    });

    it('collects no fields for pure literal expression', () => {
      const result = validateExpression({ $add: [1, 2] });
      expect(result.referencedFields.size).toBe(0);
    });
  });
});
