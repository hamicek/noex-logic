import { describe, it, expect, beforeEach } from 'vitest';
import { ExpressionEvaluator } from '../../src/expr/evaluator.js';
import { registerBuiltinOperators } from '../../src/expr/operators/index.js';
import type { EvalContext } from '../../src/expr/types.js';

describe('String operators', () => {
  let evaluator: ExpressionEvaluator;
  const ctx = (record: Record<string, unknown>): EvalContext => ({ record });

  beforeEach(() => {
    evaluator = new ExpressionEvaluator();
    registerBuiltinOperators(evaluator);
  });

  describe('$concat', () => {
    it('concatenates string literals', () => {
      expect(evaluator.evaluate({ $concat: ['hello', ' ', 'world'] }, ctx({}))).toBe('hello world');
    });

    it('concatenates field references', () => {
      expect(
        evaluator.evaluate(
          { $concat: ['$first', ' ', '$last'] },
          ctx({ first: 'John', last: 'Doe' }),
        ),
      ).toBe('John Doe');
    });

    it('converts null to empty string', () => {
      expect(
        evaluator.evaluate({ $concat: ['hello', null, 'world'] }, ctx({})),
      ).toBe('helloworld');
    });

    it('converts numbers to string', () => {
      expect(evaluator.evaluate({ $concat: ['item #', 42] }, ctx({}))).toBe('item #42');
    });

    it('returns empty string for empty array', () => {
      expect(evaluator.evaluate({ $concat: [] }, ctx({}))).toBe('');
    });
  });

  describe('$upper', () => {
    it('converts to uppercase', () => {
      expect(evaluator.evaluate({ $upper: 'hello' }, ctx({}))).toBe('HELLO');
    });

    it('converts field reference', () => {
      expect(
        evaluator.evaluate({ $upper: '$name' }, ctx({ name: 'alice' })),
      ).toBe('ALICE');
    });

    it('handles null as empty string', () => {
      expect(evaluator.evaluate({ $upper: null }, ctx({}))).toBe('');
    });
  });

  describe('$lower', () => {
    it('converts to lowercase', () => {
      expect(evaluator.evaluate({ $lower: 'HELLO' }, ctx({}))).toBe('hello');
    });

    it('converts field reference', () => {
      expect(
        evaluator.evaluate({ $lower: '$email' }, ctx({ email: 'Alice@Example.COM' })),
      ).toBe('alice@example.com');
    });
  });

  describe('$length', () => {
    it('returns string length', () => {
      expect(evaluator.evaluate({ $length: 'hello' }, ctx({}))).toBe(5);
    });

    it('returns 0 for empty string', () => {
      expect(evaluator.evaluate({ $length: '' }, ctx({}))).toBe(0);
    });

    it('returns 0 for null', () => {
      expect(evaluator.evaluate({ $length: null }, ctx({}))).toBe(0);
    });

    it('returns field value length', () => {
      expect(
        evaluator.evaluate({ $length: '$name' }, ctx({ name: 'Bob' })),
      ).toBe(3);
    });
  });

  describe('$trim', () => {
    it('trims whitespace', () => {
      expect(evaluator.evaluate({ $trim: '  hello  ' }, ctx({}))).toBe('hello');
    });

    it('trims field value', () => {
      expect(
        evaluator.evaluate({ $trim: '$input' }, ctx({ input: '  test  ' })),
      ).toBe('test');
    });

    it('handles null', () => {
      expect(evaluator.evaluate({ $trim: null }, ctx({}))).toBe('');
    });
  });

  describe('$substring', () => {
    it('extracts substring with start and length', () => {
      expect(
        evaluator.evaluate({ $substring: ['hello world', 0, 5] }, ctx({})),
      ).toBe('hello');
    });

    it('extracts from middle', () => {
      expect(
        evaluator.evaluate({ $substring: ['hello world', 6, 5] }, ctx({})),
      ).toBe('world');
    });

    it('extracts to end when no length', () => {
      expect(
        evaluator.evaluate({ $substring: ['hello world', 6] }, ctx({})),
      ).toBe('world');
    });

    it('works with field reference', () => {
      expect(
        evaluator.evaluate(
          { $substring: ['$code', 0, 3] },
          ctx({ code: 'CZ-12345' }),
        ),
      ).toBe('CZ-');
    });
  });
});
