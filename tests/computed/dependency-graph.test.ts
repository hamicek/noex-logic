import { describe, it, expect } from 'vitest';
import {
  topologicalSort,
  CyclicDependencyError,
} from '../../src/computed/dependency-graph.js';

describe('topologicalSort', () => {
  it('returns empty array for no fields', () => {
    expect(topologicalSort({})).toEqual([]);
  });

  it('returns single field', () => {
    expect(
      topologicalSort({ total: { depends: ['qty', 'price'] } }),
    ).toEqual(['total']);
  });

  it('returns independent fields in insertion order', () => {
    const result = topologicalSort({
      a: { depends: ['x'] },
      b: { depends: ['y'] },
      c: { depends: ['z'] },
    });
    expect(result).toHaveLength(3);
    expect(result).toContain('a');
    expect(result).toContain('b');
    expect(result).toContain('c');
  });

  it('orders dependent field after its dependency', () => {
    const result = topologicalSort({
      total: { depends: ['subtotal'] },
      subtotal: { depends: ['qty', 'price'] },
    });
    expect(result.indexOf('subtotal')).toBeLessThan(
      result.indexOf('total'),
    );
  });

  it('handles chain A → B → C', () => {
    const result = topologicalSort({
      c: { depends: ['b'] },
      b: { depends: ['a'] },
      a: { depends: ['x'] },
    });
    expect(result.indexOf('a')).toBeLessThan(result.indexOf('b'));
    expect(result.indexOf('b')).toBeLessThan(result.indexOf('c'));
  });

  it('handles diamond dependency', () => {
    // d depends on b and c, both depend on a
    const result = topologicalSort({
      d: { depends: ['b', 'c'] },
      c: { depends: ['a'] },
      b: { depends: ['a'] },
      a: { depends: ['x'] },
    });
    expect(result.indexOf('a')).toBeLessThan(result.indexOf('b'));
    expect(result.indexOf('a')).toBeLessThan(result.indexOf('c'));
    expect(result.indexOf('b')).toBeLessThan(result.indexOf('d'));
    expect(result.indexOf('c')).toBeLessThan(result.indexOf('d'));
  });

  it('ignores source field dependencies (not in the map)', () => {
    const result = topologicalSort({
      total: { depends: ['qty', 'price', 'subtotal'] },
      subtotal: { depends: ['qty', 'price'] },
    });
    // 'qty' and 'price' are source fields, ignored in ordering
    expect(result.indexOf('subtotal')).toBeLessThan(
      result.indexOf('total'),
    );
  });

  it('throws CyclicDependencyError for direct cycle (A ↔ B)', () => {
    expect(() =>
      topologicalSort({
        a: { depends: ['b'] },
        b: { depends: ['a'] },
      }),
    ).toThrow(CyclicDependencyError);
  });

  it('throws CyclicDependencyError for indirect cycle (A → B → C → A)', () => {
    expect(() =>
      topologicalSort({
        a: { depends: ['c'] },
        b: { depends: ['a'] },
        c: { depends: ['b'] },
      }),
    ).toThrow(CyclicDependencyError);
  });

  it('includes cyclic field names in the error', () => {
    try {
      topologicalSort({
        x: { depends: ['y'] },
        y: { depends: ['x'] },
        z: { depends: ['src'] },
      });
      expect.fail('Should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(CyclicDependencyError);
      const err = e as CyclicDependencyError;
      expect(err.fields).toContain('x');
      expect(err.fields).toContain('y');
      // z is not in the cycle
      expect(err.fields).not.toContain('z');
    }
  });

  it('self-referencing field is a cycle', () => {
    expect(() =>
      topologicalSort({
        a: { depends: ['a'] },
      }),
    ).toThrow(CyclicDependencyError);
  });
});
