import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Store } from '@hamicek/noex-store';
import {
  createEvaluator,
  ViewManager,
  selectStrategy,
} from '../../src/index.js';
import type { ExpressionEvaluator } from '../../src/expr/index.js';
import type { DerivedViewDefinition } from '../../src/views/types.js';

// ── Strategy Selection ────────────────────────────────────────────────────

describe('selectStrategy — aggregate views', () => {
  it('returns incremental-aggregate for single source with groupBy', () => {
    const def: DerivedViewDefinition = {
      name: 'v',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', total: { $sum: 'o.total' } },
    };
    expect(selectStrategy(def)).toBe('incremental-aggregate');
  });

  it('returns full for multi-source with groupBy', () => {
    const def: DerivedViewDefinition = {
      name: 'v',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      groupBy: 'c.id',
      select: { name: 'c.name', total: { $sum: 'i.total' } },
    };
    expect(selectStrategy(def)).toBe('full');
  });

  it('returns full for single source with groupBy and view ref', () => {
    const def: DerivedViewDefinition = {
      name: 'v',
      from: { o: '@other_view' },
      groupBy: 'o.status',
      select: { status: 'o.status', count: { $count: '*' } },
    };
    expect(selectStrategy(def)).toBe('full');
  });
});

// ── Integration Tests ─────────────────────────────────────────────────────

let store: Store;
let evaluator: ExpressionEvaluator;
let manager: ViewManager;

beforeEach(async () => {
  store = await Store.start();
  evaluator = createEvaluator();
  manager = new ViewManager(store, evaluator);
});

afterEach(async () => {
  await manager.destroy();
  await store.stop();
});

async function defineOrdersBucket(): Promise<void> {
  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id: { type: 'string', required: true },
      status: { type: 'string', required: true },
      total: { type: 'number', required: true },
      region: { type: 'string' },
    },
  });
}

// ── $sum ──────────────────────────────────────────────────────────────────

describe('Incremental aggregate — $sum', () => {
  it('computes initial sum and updates on insert', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200 });
    await store.bucket('orders').insert({ id: '3', status: 'pending', total: 50 });

    await manager.define({
      name: 'order_totals',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', total: { $sum: 'o.total' } },
      reactive: true,
    });

    const results = manager.query('order_totals');
    expect(results).toEqual(
      expect.arrayContaining([
        { status: 'paid', total: 300 },
        { status: 'pending', total: 50 },
      ]),
    );

    // Insert another paid order
    await store.bucket('orders').insert({ id: '4', status: 'paid', total: 150 });
    await manager.settle();

    expect(manager.query('order_totals')).toEqual(
      expect.arrayContaining([
        { status: 'paid', total: 450 },
        { status: 'pending', total: 50 },
      ]),
    );
  });

  it('updates sum on delete', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200 });

    await manager.define({
      name: 'order_totals',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', total: { $sum: 'o.total' } },
      reactive: true,
    });

    expect(manager.query('order_totals')).toEqual([
      { status: 'paid', total: 300 },
    ]);

    await store.bucket('orders').delete('1');
    await manager.settle();

    expect(manager.query('order_totals')).toEqual([
      { status: 'paid', total: 200 },
    ]);
  });

  it('updates sum when aggregated field changes', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200 });

    await manager.define({
      name: 'order_totals',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', total: { $sum: 'o.total' } },
      reactive: true,
    });

    await store.bucket('orders').update('1', { total: 500 });
    await manager.settle();

    expect(manager.query('order_totals')).toEqual([
      { status: 'paid', total: 700 },
    ]);
  });
});

// ── $count ────────────────────────────────────────────────────────────────

describe('Incremental aggregate — $count', () => {
  it('computes count and updates on insert/delete', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200 });

    await manager.define({
      name: 'order_counts',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', count: { $count: '*' } },
      reactive: true,
    });

    expect(manager.query('order_counts')).toEqual([
      { status: 'paid', count: 2 },
    ]);

    await store.bucket('orders').insert({ id: '3', status: 'paid', total: 50 });
    await manager.settle();

    expect(manager.query('order_counts')).toEqual([
      { status: 'paid', count: 3 },
    ]);

    await store.bucket('orders').delete('2');
    await manager.settle();

    expect(manager.query('order_counts')).toEqual([
      { status: 'paid', count: 2 },
    ]);
  });
});

// ── $avg ──────────────────────────────────────────────────────────────────

describe('Incremental aggregate — $avg', () => {
  it('computes average and updates on insert', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 300 });

    await manager.define({
      name: 'order_avg',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', avg: { $avg: 'o.total' } },
      reactive: true,
    });

    expect(manager.query('order_avg')).toEqual([
      { status: 'paid', avg: 200 },
    ]);

    // Insert record — avg should become (100+300+200)/3 = 200
    await store.bucket('orders').insert({ id: '3', status: 'paid', total: 200 });
    await manager.settle();

    expect(manager.query('order_avg')).toEqual([
      { status: 'paid', avg: 200 },
    ]);
  });
});

// ── $min / $max ──────────────────────────────────────────────────────────

describe('Incremental aggregate — $min/$max', () => {
  it('computes min/max and recomputes on delete of extremum', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 300 });
    await store.bucket('orders').insert({ id: '3', status: 'paid', total: 200 });

    await manager.define({
      name: 'order_extremes',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: {
        status: 'o.status',
        minTotal: { $min: 'o.total' },
        maxTotal: { $max: 'o.total' },
      },
      reactive: true,
    });

    expect(manager.query('order_extremes')).toEqual([
      { status: 'paid', minTotal: 100, maxTotal: 300 },
    ]);

    // Delete the min record — min should now be 200
    await store.bucket('orders').delete('1');
    await manager.settle();

    expect(manager.query('order_extremes')).toEqual([
      { status: 'paid', minTotal: 200, maxTotal: 300 },
    ]);

    // Delete the max record — max should now be 200
    await store.bucket('orders').delete('2');
    await manager.settle();

    expect(manager.query('order_extremes')).toEqual([
      { status: 'paid', minTotal: 200, maxTotal: 200 },
    ]);
  });
});

// ── Group movement ───────────────────────────────────────────────────────

describe('Incremental aggregate — group changes', () => {
  it('moves record between groups when groupBy field changes', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200 });
    await store.bucket('orders').insert({ id: '3', status: 'pending', total: 50 });

    await manager.define({
      name: 'order_totals',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', total: { $sum: 'o.total' } },
      reactive: true,
    });

    // Move order 2 from paid to pending
    await store.bucket('orders').update('2', { status: 'pending' });
    await manager.settle();

    expect(manager.query('order_totals')).toEqual(
      expect.arrayContaining([
        { status: 'paid', total: 100 },
        { status: 'pending', total: 250 },
      ]),
    );
  });

  it('creates new group on insert with new group key', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'order_totals',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', total: { $sum: 'o.total' } },
      reactive: true,
    });

    expect(manager.query('order_totals')).toEqual([
      { status: 'paid', total: 100 },
    ]);

    // Insert into new group
    await store.bucket('orders').insert({ id: '2', status: 'shipped', total: 300 });
    await manager.settle();

    expect(manager.query('order_totals')).toEqual(
      expect.arrayContaining([
        { status: 'paid', total: 100 },
        { status: 'shipped', total: 300 },
      ]),
    );
  });

  it('removes group when last member is deleted', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'pending', total: 50 });

    await manager.define({
      name: 'order_totals',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', total: { $sum: 'o.total' } },
      reactive: true,
    });

    expect(manager.query('order_totals')).toHaveLength(2);

    await store.bucket('orders').delete('2');
    await manager.settle();

    expect(manager.query('order_totals')).toEqual([
      { status: 'paid', total: 100 },
    ]);
  });
});

// ── Subscribers ──────────────────────────────────────────────────────────

describe('Incremental aggregate — subscribers', () => {
  it('notifies subscribers after incremental aggregate change', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'order_totals',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', total: { $sum: 'o.total' } },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('order_totals', (data) => received.push(data));

    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200 });
    await manager.settle();

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual([{ status: 'paid', total: 300 }]);
  });
});

// ── With filter ──────────────────────────────────────────────────────────

describe('Incremental aggregate — with filter', () => {
  it('respects where filter on aggregated view', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100, region: 'EU' });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200, region: 'US' });
    await store.bucket('orders').insert({ id: '3', status: 'paid', total: 300, region: 'EU' });

    await manager.define({
      name: 'eu_totals',
      from: { o: 'orders' },
      where: { 'o.region': 'EU' },
      groupBy: 'o.status',
      select: { status: 'o.status', total: { $sum: 'o.total' } },
      reactive: true,
    });

    expect(manager.query('eu_totals')).toEqual([
      { status: 'paid', total: 400 },
    ]);

    // Insert non-EU order — should not affect view
    await store.bucket('orders').insert({ id: '4', status: 'paid', total: 500, region: 'US' });
    await manager.settle();

    expect(manager.query('eu_totals')).toEqual([
      { status: 'paid', total: 400 },
    ]);

    // Insert EU order — should update aggregate
    await store.bucket('orders').insert({ id: '5', status: 'paid', total: 150, region: 'EU' });
    await manager.settle();

    expect(manager.query('eu_totals')).toEqual([
      { status: 'paid', total: 550 },
    ]);
  });
});

// ── OrderBy + Limit ─────────────────────────────────────────────────────

describe('Incremental aggregate — orderBy + limit', () => {
  it('maintains orderBy and limit after incremental changes', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 300 });
    await store.bucket('orders').insert({ id: '2', status: 'pending', total: 100 });
    await store.bucket('orders').insert({ id: '3', status: 'shipped', total: 200 });

    await manager.define({
      name: 'top_groups',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', total: { $sum: 'o.total' } },
      orderBy: [{ field: 'total', direction: 'desc' }],
      limit: 2,
      reactive: true,
    });

    expect(manager.query('top_groups')).toEqual([
      { status: 'paid', total: 300 },
      { status: 'shipped', total: 200 },
    ]);

    // Boost pending above shipped
    await store.bucket('orders').insert({ id: '4', status: 'pending', total: 250 });
    await manager.settle();

    expect(manager.query('top_groups')).toEqual([
      { status: 'pending', total: 350 },
      { status: 'paid', total: 300 },
    ]);
  });
});

// ── Multiple groupBy fields ─────────────────────────────────────────────

describe('Incremental aggregate — multiple groupBy', () => {
  it('supports groupBy with multiple fields', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100, region: 'EU' });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200, region: 'US' });
    await store.bucket('orders').insert({ id: '3', status: 'paid', total: 50, region: 'EU' });
    await store.bucket('orders').insert({ id: '4', status: 'pending', total: 75, region: 'EU' });

    await manager.define({
      name: 'regional_totals',
      from: { o: 'orders' },
      groupBy: ['o.status', 'o.region'],
      select: {
        status: 'o.status',
        region: 'o.region',
        total: { $sum: 'o.total' },
      },
      reactive: true,
    });

    const results = manager.query('regional_totals');
    expect(results).toEqual(
      expect.arrayContaining([
        { status: 'paid', region: 'EU', total: 150 },
        { status: 'paid', region: 'US', total: 200 },
        { status: 'pending', region: 'EU', total: 75 },
      ]),
    );
    expect(results).toHaveLength(3);

    // Insert into existing group
    await store.bucket('orders').insert({ id: '5', status: 'paid', total: 100, region: 'EU' });
    await manager.settle();

    const updated = manager.query('regional_totals');
    expect(updated).toEqual(
      expect.arrayContaining([
        { status: 'paid', region: 'EU', total: 250 },
        { status: 'paid', region: 'US', total: 200 },
        { status: 'pending', region: 'EU', total: 75 },
      ]),
    );
  });
});
