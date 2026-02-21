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

describe('selectStrategy', () => {
  it('returns incremental-simple for single source, no groupBy', () => {
    const def: DerivedViewDefinition = {
      name: 'v',
      from: { o: 'orders' },
      select: { id: 'o.id' },
    };
    expect(selectStrategy(def)).toBe('incremental-simple');
  });

  it('returns incremental-join for multiple sources', () => {
    const def: DerivedViewDefinition = {
      name: 'v',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      select: { id: 'i.id', name: 'c.name' },
    };
    expect(selectStrategy(def)).toBe('incremental-join');
  });

  it('returns incremental-aggregate for single source with groupBy', () => {
    const def: DerivedViewDefinition = {
      name: 'v',
      from: { o: 'orders' },
      groupBy: 'o.status',
      select: { status: 'o.status', count: { $count: 'o.id' } },
    };
    expect(selectStrategy(def)).toBe('incremental-aggregate');
  });

  it('returns full for view-to-view reference', () => {
    const def: DerivedViewDefinition = {
      name: 'v',
      from: { base: '@other_view' },
      select: { id: 'base.id' },
    };
    expect(selectStrategy(def)).toBe('full');
  });
});

// ── Incremental Simple Integration Tests ──────────────────────────────────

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

// ── Insert ────────────────────────────────────────────────────────────────

describe('Incremental simple — insert', () => {
  it('adds record matching filter incrementally', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 100 },
    ]);

    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200 });
    await manager.settle();

    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 100 },
      { id: '2', total: 200 },
    ]);
  });

  it('does not add record that fails filter', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('paid_orders', (data) => received.push(data));

    await store.bucket('orders').insert({ id: '2', status: 'pending', total: 200 });
    await manager.settle();

    // Delta filtering skips non-matching insert entirely
    expect(received).toHaveLength(0);
    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 100 },
    ]);
  });

  it('adds record to view without filter', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'all_orders',
      from: { o: 'orders' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    await store.bucket('orders').insert({ id: '2', status: 'pending', total: 200 });
    await manager.settle();

    expect(manager.query('all_orders')).toEqual(
      expect.arrayContaining([
        { id: '1', total: 100 },
        { id: '2', total: 200 },
      ]),
    );
    expect(manager.query('all_orders')).toHaveLength(2);
  });

  it('maintains orderBy after incremental insert', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 300 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 100 });

    await manager.define({
      name: 'sorted_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      orderBy: [{ field: 'total', direction: 'asc' }],
      reactive: true,
    });

    expect(manager.query('sorted_orders')).toEqual([
      { id: '2', total: 100 },
      { id: '1', total: 300 },
    ]);

    await store.bucket('orders').insert({ id: '3', status: 'paid', total: 200 });
    await manager.settle();

    expect(manager.query('sorted_orders')).toEqual([
      { id: '2', total: 100 },
      { id: '3', total: 200 },
      { id: '1', total: 300 },
    ]);
  });
});

// ── Delete ────────────────────────────────────────────────────────────────

describe('Incremental simple — delete', () => {
  it('removes record from results on delete', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200 });

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    expect(manager.query('paid_orders')).toHaveLength(2);

    await store.bucket('orders').delete('1');
    await manager.settle();

    expect(manager.query('paid_orders')).toEqual([
      { id: '2', total: 200 },
    ]);
  });
});

// ── Update ────────────────────────────────────────────────────────────────

describe('Incremental simple — update', () => {
  it('updates record entering filter', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'pending', total: 100 });

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    expect(manager.query('paid_orders')).toEqual([]);

    await store.bucket('orders').update('1', { status: 'paid' });
    await manager.settle();

    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 100 },
    ]);
  });

  it('removes record leaving filter', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 100 },
    ]);

    await store.bucket('orders').update('1', { status: 'refunded' });
    await manager.settle();

    expect(manager.query('paid_orders')).toEqual([]);
  });

  it('updates output fields when record stays in filter', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    await store.bucket('orders').update('1', { total: 999 });
    await manager.settle();

    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 999 },
    ]);
  });
});

// ── Subscriber notification ──────────────────────────────────────────────

describe('Incremental simple — subscribers', () => {
  it('notifies subscribers after incremental insert', async () => {
    await defineOrdersBucket();

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('paid_orders', (data) => received.push(data));

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await manager.settle();

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual([{ id: '1', total: 100 }]);
  });

  it('notifies subscribers after incremental delete', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 200 });

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('paid_orders', (data) => received.push(data));

    await store.bucket('orders').delete('1');
    await manager.settle();

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual([{ id: '2', total: 200 }]);
  });
});

// ── Limit ────────────────────────────────────────────────────────────────

describe('Incremental simple — limit', () => {
  it('respects limit after incremental insert with orderBy', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 300 });
    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 100 });

    await manager.define({
      name: 'top_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      orderBy: [{ field: 'total', direction: 'desc' }],
      limit: 2,
      reactive: true,
    });

    expect(manager.query('top_orders')).toEqual([
      { id: '1', total: 300 },
      { id: '2', total: 100 },
    ]);

    // Insert a record with total=200 — fits between existing, but limit=2
    await store.bucket('orders').insert({ id: '3', status: 'paid', total: 200 });
    await manager.settle();

    // Top 2 by total desc: 300, 200
    expect(manager.query('top_orders')).toEqual([
      { id: '1', total: 300 },
      { id: '3', total: 200 },
    ]);
  });
});
