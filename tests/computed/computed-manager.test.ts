import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Store } from '@hamicek/noex-store';
import { ComputedManager } from '../../src/computed/computed-manager.js';
import { CyclicDependencyError } from '../../src/computed/dependency-graph.js';
import { createEvaluator } from '../../src/index.js';
import type { ExpressionEvaluator } from '../../src/expr/evaluator.js';
import type { Expression } from '../../src/expr/types.js';

describe('ComputedManager', () => {
  let store: Store;
  let evaluator: ExpressionEvaluator;
  let manager: ComputedManager;

  beforeEach(async () => {
    store = await Store.start();
    evaluator = createEvaluator();
    manager = new ComputedManager(store, evaluator);
  });

  afterEach(async () => {
    await manager.destroy();
    await store.stop();
  });

  // ── Helpers ──────────────────────────────────────────────────────

  async function defineItemsBucket(): Promise<void> {
    await store.defineBucket('items', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        quantity: { type: 'number' },
        unitPrice: { type: 'number' },
        discount: { type: 'number' },
        taxRate: { type: 'number' },
      },
    });
  }

  async function defineUsersBucket(): Promise<void> {
    await store.defineBucket('users', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        firstName: { type: 'string' },
        lastName: { type: 'string' },
        age: { type: 'number' },
      },
    });
  }

  // ── Basic insert → computed value ────────────────────────────────

  describe('basic recomputation on insert', () => {
    it('computes a single field on insert', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 5,
        unitPrice: 10,
      });
      await manager.settle();

      const record = await store.bucket('items').get('1');
      expect((record as Record<string, unknown>)['total']).toBe(50);
    });

    it('computes multiple independent fields on insert', async () => {
      await defineUsersBucket();
      await manager.define({
        bucket: 'users',
        fields: {
          fullName: {
            depends: ['firstName', 'lastName'],
            expr: { $concat: ['$firstName', ' ', '$lastName'] },
          },
          isAdult: {
            depends: ['age'],
            expr: { $gte: ['$age', 18] },
          },
        },
      });

      await store.bucket('users').insert({
        id: 'u1',
        firstName: 'Jan',
        lastName: 'Novak',
        age: 25,
      });
      await manager.settle();

      const record = await store.bucket('users').get('u1');
      const data = record as Record<string, unknown>;
      expect(data['fullName']).toBe('Jan Novak');
      expect(data['isAdult']).toBe(true);
    });
  });

  // ── Basic update → recomputed ────────────────────────────────────

  describe('recomputation on update', () => {
    it('recomputes when a source dependency changes', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 5,
        unitPrice: 10,
      });
      await manager.settle();

      // Update quantity
      await store.bucket('items').update('1', { quantity: 8 });
      await manager.settle();

      const record = await store.bucket('items').get('1');
      expect((record as Record<string, unknown>)['total']).toBe(80);
    });

    it('recomputes when any source dependency changes', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 5,
        unitPrice: 10,
      });
      await manager.settle();

      // Update unitPrice
      await store.bucket('items').update('1', { unitPrice: 20 });
      await manager.settle();

      const record = await store.bucket('items').get('1');
      expect((record as Record<string, unknown>)['total']).toBe(100);
    });
  });

  // ── Ignoring unrelated updates ───────────────────────────────────

  describe('ignoring unrelated updates', () => {
    it('does not recompute when non-dependency field changes', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 5,
        unitPrice: 10,
        discount: 0,
      });
      await manager.settle();

      // Update discount — not in depends
      await store.bucket('items').update('1', { discount: 0.1 });
      await manager.settle();

      // total should still be 50, not recomputed with discount
      const record = await store.bucket('items').get('1');
      expect((record as Record<string, unknown>)['total']).toBe(50);
    });
  });

  // ── Chaining (A → B → C) ────────────────────────────────────────

  describe('chaining computed fields', () => {
    it('computes chained fields in topological order', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          subtotal: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
          total: {
            depends: ['subtotal', 'taxRate'],
            expr: {
              $multiply: [
                '$subtotal',
                { $add: [1, '$taxRate'] },
              ],
            },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 10,
        unitPrice: 100,
        taxRate: 0.21,
      });
      await manager.settle();

      const record = await store.bucket('items').get('1');
      const data = record as Record<string, unknown>;
      expect(data['subtotal']).toBe(1000);
      expect(data['total']).toBeCloseTo(1210);
    });

    it('updates propagate through the chain', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          subtotal: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
          total: {
            depends: ['subtotal', 'taxRate'],
            expr: {
              $multiply: [
                '$subtotal',
                { $add: [1, '$taxRate'] },
              ],
            },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 10,
        unitPrice: 100,
        taxRate: 0.21,
      });
      await manager.settle();

      // Update quantity — should cascade through subtotal → total
      await store.bucket('items').update('1', { quantity: 5 });
      await manager.settle();

      const record = await store.bucket('items').get('1');
      const data = record as Record<string, unknown>;
      expect(data['subtotal']).toBe(500);
      expect(data['total']).toBeCloseTo(605);
    });

    it('handles three-level chain A → B → C', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          base: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
          discounted: {
            depends: ['base', 'discount'],
            expr: {
              $multiply: ['$base', { $subtract: [1, '$discount'] }],
            },
          },
          final: {
            depends: ['discounted', 'taxRate'],
            expr: {
              $multiply: [
                '$discounted',
                { $add: [1, '$taxRate'] },
              ],
            },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 10,
        unitPrice: 100,
        discount: 0.1,
        taxRate: 0.2,
      });
      await manager.settle();

      const record = await store.bucket('items').get('1');
      const data = record as Record<string, unknown>;
      // 10 * 100 = 1000
      expect(data['base']).toBe(1000);
      // 1000 * 0.9 = 900
      expect(data['discounted']).toBeCloseTo(900);
      // 900 * 1.2 = 1080
      expect(data['final']).toBeCloseTo(1080);
    });
  });

  // ── Infinite loop prevention ─────────────────────────────────────

  describe('infinite loop prevention', () => {
    it('computed update does not trigger another recomputation', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 3,
        unitPrice: 7,
      });
      await manager.settle();

      // If infinite loop occurred, settle() would never resolve
      const record = await store.bucket('items').get('1');
      expect((record as Record<string, unknown>)['total']).toBe(21);
    });

    it('handles multiple records without infinite loop', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      for (let i = 0; i < 10; i++) {
        await store.bucket('items').insert({
          id: String(i),
          quantity: i + 1,
          unitPrice: 10,
        });
      }
      await manager.settle();

      for (let i = 0; i < 10; i++) {
        const record = await store.bucket('items').get(String(i));
        expect((record as Record<string, unknown>)['total']).toBe(
          (i + 1) * 10,
        );
      }
    });
  });

  // ── Cycle detection ──────────────────────────────────────────────

  describe('cycle detection', () => {
    it('throws CyclicDependencyError for direct cycle', async () => {
      await defineItemsBucket();
      await expect(
        manager.define({
          bucket: 'items',
          fields: {
            a: { depends: ['b'], expr: '$b' },
            b: { depends: ['a'], expr: '$a' },
          },
        }),
      ).rejects.toThrow(CyclicDependencyError);
    });

    it('throws CyclicDependencyError for indirect cycle', async () => {
      await defineItemsBucket();
      await expect(
        manager.define({
          bucket: 'items',
          fields: {
            a: { depends: ['c'], expr: '$c' },
            b: { depends: ['a'], expr: '$a' },
            c: { depends: ['b'], expr: '$b' },
          },
        }),
      ).rejects.toThrow(CyclicDependencyError);
    });
  });

  // ── Expression validation ────────────────────────────────────────

  describe('expression validation', () => {
    it('throws on invalid expression', async () => {
      await defineItemsBucket();
      await expect(
        manager.define({
          bucket: 'items',
          fields: {
            bad: {
              depends: ['quantity'],
              expr: { $unknown: '$quantity' } as Expression,
            },
          },
        }),
      ).rejects.toThrow('Invalid expression');
    });

    it('throws on malformed operator arguments', async () => {
      await defineItemsBucket();
      await expect(
        manager.define({
          bucket: 'items',
          fields: {
            bad: {
              depends: ['quantity'],
              expr: { $add: '$quantity' } as Expression,
            },
          },
        }),
      ).rejects.toThrow('Invalid expression');
    });

    it('throws when expression references a field not declared in depends', async () => {
      await defineItemsBucket();
      await expect(
        manager.define({
          bucket: 'items',
          fields: {
            total: {
              depends: ['quantity'],
              expr: { $multiply: ['$quantity', '$unitPrice'] },
            },
          },
        }),
      ).rejects.toThrow(
        'Computed field "total" references "$unitPrice" but does not declare it in depends',
      );
    });

    it('accepts when all referenced fields are declared in depends', async () => {
      await defineItemsBucket();
      await expect(
        manager.define({
          bucket: 'items',
          fields: {
            total: {
              depends: ['quantity', 'unitPrice'],
              expr: { $multiply: ['$quantity', '$unitPrice'] },
            },
          },
        }),
      ).resolves.toBeUndefined();
    });

    it('allows extra depends without reference (context fields)', async () => {
      await defineItemsBucket();
      await expect(
        manager.define({
          bucket: 'items',
          fields: {
            doubled: {
              depends: ['quantity', 'unitPrice'],
              expr: { $multiply: ['$quantity', 2] },
            },
          },
        }),
      ).resolves.toBeUndefined();
    });
  });

  // ── Already defined ──────────────────────────────────────────────

  describe('already defined', () => {
    it('throws when defining computed fields for the same bucket twice', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await expect(
        manager.define({
          bucket: 'items',
          fields: {
            other: { depends: ['quantity'], expr: '$quantity' },
          },
        }),
      ).rejects.toThrow('already defined');
    });
  });

  // ── Existing records recomputed on define ─────────────────────────

  describe('existing records on define', () => {
    it('recomputes existing records when computed fields are defined', async () => {
      await defineItemsBucket();

      // Insert records BEFORE defining computed fields
      await store.bucket('items').insert({
        id: '1',
        quantity: 3,
        unitPrice: 10,
      });
      await store.bucket('items').insert({
        id: '2',
        quantity: 7,
        unitPrice: 5,
      });

      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      const r1 = await store.bucket('items').get('1');
      const r2 = await store.bucket('items').get('2');
      expect((r1 as Record<string, unknown>)['total']).toBe(30);
      expect((r2 as Record<string, unknown>)['total']).toBe(35);
    });
  });

  // ── Drop ─────────────────────────────────────────────────────────

  describe('drop', () => {
    it('stops recomputing after drop', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 5,
        unitPrice: 10,
      });
      await manager.settle();
      expect(
        (
          (await store.bucket('items').get('1')) as Record<
            string,
            unknown
          >
        )['total'],
      ).toBe(50);

      // Drop computed fields
      expect(manager.drop('items')).toBe(true);

      // Update should NOT trigger recomputation
      await store.bucket('items').update('1', { quantity: 20 });
      await store.settle();

      const record = await store.bucket('items').get('1');
      // total remains 50 (not recomputed to 200)
      expect((record as Record<string, unknown>)['total']).toBe(50);
    });

    it('returns false when dropping non-existent config', () => {
      expect(manager.drop('nonexistent')).toBe(false);
    });

    it('allows re-defining after drop', async () => {
      await defineItemsBucket();

      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });
      manager.drop('items');

      // Re-define with a different expression
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $add: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 5,
        unitPrice: 10,
      });
      await manager.settle();

      const record = await store.bucket('items').get('1');
      // Now total = add, not multiply
      expect((record as Record<string, unknown>)['total']).toBe(15);
    });
  });

  // ── List and get ─────────────────────────────────────────────────

  describe('list and get', () => {
    it('list returns all configs', async () => {
      await defineItemsBucket();
      await defineUsersBucket();

      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });
      await manager.define({
        bucket: 'users',
        fields: {
          fullName: {
            depends: ['firstName', 'lastName'],
            expr: { $concat: ['$firstName', ' ', '$lastName'] },
          },
        },
      });

      const list = manager.list();
      expect(list).toHaveLength(2);
      expect(list.map((c) => c.bucket).sort()).toEqual([
        'items',
        'users',
      ]);
    });

    it('get returns config for a bucket', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      const config = manager.get('items');
      expect(config).toBeDefined();
      expect(config!.bucket).toBe('items');
      expect(config!.fields['total']).toBeDefined();
    });

    it('get returns undefined for non-existent bucket', () => {
      expect(manager.get('nonexistent')).toBeUndefined();
    });
  });

  // ── Complex expressions ──────────────────────────────────────────

  describe('complex expressions', () => {
    it('handles conditional computed field', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          // Apply discount only if quantity >= 10
          effectivePrice: {
            depends: ['quantity', 'unitPrice'],
            expr: {
              $cond: [
                { $gte: ['$quantity', 10] },
                { $multiply: ['$unitPrice', 0.9] },
                '$unitPrice',
              ],
            },
          },
        },
      });

      await store.bucket('items').insert({
        id: 'small',
        quantity: 5,
        unitPrice: 100,
      });
      await store.bucket('items').insert({
        id: 'large',
        quantity: 20,
        unitPrice: 100,
      });
      await manager.settle();

      const small = await store.bucket('items').get('small');
      const large = await store.bucket('items').get('large');
      expect((small as Record<string, unknown>)['effectivePrice']).toBe(
        100,
      );
      expect(
        (large as Record<string, unknown>)['effectivePrice'],
      ).toBeCloseTo(90);
    });

    it('handles string computed field', async () => {
      await defineUsersBucket();
      await manager.define({
        bucket: 'users',
        fields: {
          displayName: {
            depends: ['firstName', 'lastName'],
            expr: {
              $concat: [
                { $upper: { $substring: ['$firstName', 0, 1] } },
                '. ',
                '$lastName',
              ],
            },
          },
        },
      });

      await store.bucket('users').insert({
        id: 'u1',
        firstName: 'jan',
        lastName: 'Novak',
        age: 30,
      });
      await manager.settle();

      const record = await store.bucket('users').get('u1');
      expect((record as Record<string, unknown>)['displayName']).toBe(
        'J. Novak',
      );
    });
  });

  // ── Edge cases ───────────────────────────────────────────────────

  describe('edge cases', () => {
    it('handles null field values gracefully', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await store.bucket('items').insert({ id: '1', quantity: 5 });
      await manager.settle();

      // unitPrice is undefined → arithmetic treats it as 0
      const record = await store.bucket('items').get('1');
      expect((record as Record<string, unknown>)['total']).toBe(0);
    });

    it('works when bucket has no records on define', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });
      // No error, nothing to compute
      expect(manager.get('items')).toBeDefined();
    });

    it('handles multiple updates to the same record', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 1,
        unitPrice: 10,
      });
      await manager.settle();

      await store.bucket('items').update('1', { quantity: 2 });
      await manager.settle();

      await store.bucket('items').update('1', { quantity: 3 });
      await manager.settle();

      await store.bucket('items').update('1', { quantity: 4 });
      await manager.settle();

      const record = await store.bucket('items').get('1');
      expect((record as Record<string, unknown>)['total']).toBe(40);
    });
  });

  // ── Destroy ──────────────────────────────────────────────────────

  describe('destroy', () => {
    it('cleans up all state', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await manager.destroy();

      expect(manager.list()).toHaveLength(0);
      expect(manager.get('items')).toBeUndefined();
    });

    it('stops recomputing after destroy', async () => {
      await defineItemsBucket();
      await manager.define({
        bucket: 'items',
        fields: {
          total: {
            depends: ['quantity', 'unitPrice'],
            expr: { $multiply: ['$quantity', '$unitPrice'] },
          },
        },
      });

      await store.bucket('items').insert({
        id: '1',
        quantity: 5,
        unitPrice: 10,
      });
      await manager.settle();

      await manager.destroy();

      await store.bucket('items').update('1', { quantity: 99 });
      await store.settle();

      // total should remain 50
      const record = await store.bucket('items').get('1');
      expect((record as Record<string, unknown>)['total']).toBe(50);
    });
  });
});
