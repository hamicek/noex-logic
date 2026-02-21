import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Store } from '@hamicek/noex-store';
import {
  createEvaluator,
  ViewManager,
} from '../../src/index.js';
import type { ExpressionEvaluator } from '../../src/expr/index.js';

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

// ── Irrelevant changes are skipped ──────────────────────────────────────

describe('Delta filtering — irrelevant changes skipped', () => {
  it('skips insert that does not match simple equality filter', async () => {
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

    // Insert a 'pending' order — does NOT match 'paid' filter → should be skipped
    await store.bucket('orders').insert({ id: '2', status: 'pending', total: 200 });
    await manager.settle();

    expect(received).toHaveLength(0);
    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 100 },
    ]);
  });

  it('skips delete of record that does not match filter', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'pending', total: 200 });

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('paid_orders', (data) => received.push(data));

    // Delete the 'pending' order — was never in view results → skip
    await store.bucket('orders').delete('2');
    await manager.settle();

    expect(received).toHaveLength(0);
    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 100 },
    ]);
  });

  it('skips update where neither old nor new matches filter', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });
    await store.bucket('orders').insert({ id: '2', status: 'pending', total: 200 });

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('paid_orders', (data) => received.push(data));

    // Update 'pending' → 'cancelled' (neither matches 'paid') → skip
    await store.bucket('orders').update('2', { status: 'cancelled' });
    await manager.settle();

    expect(received).toHaveLength(0);
  });
});

// ── Relevant changes trigger refresh ────────────────────────────────────

describe('Delta filtering — relevant changes trigger refresh', () => {
  it('refreshes on insert that matches filter', async () => {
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

    await store.bucket('orders').insert({ id: '2', status: 'paid', total: 300 });
    await manager.settle();

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual([
      { id: '1', total: 100 },
      { id: '2', total: 300 },
    ]);
  });

  it('refreshes on delete of matching record', async () => {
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

    await store.bucket('orders').delete('2');
    await manager.settle();

    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 100 },
    ]);
  });

  it('refreshes on update of matching record', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'paid_orders',
      from: { o: 'orders' },
      where: { 'o.status': 'paid' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    // Update total on a 'paid' order — both old and new match filter
    await store.bucket('orders').update('1', { total: 999 });
    await manager.settle();

    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 999 },
    ]);
  });
});

// ── Update entering / leaving filter ────────────────────────────────────

describe('Delta filtering — update entering/leaving filter', () => {
  it('refreshes when record enters filter (new matches)', async () => {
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

    // 'pending' → 'paid' — new matches → relevant
    await store.bucket('orders').update('1', { status: 'paid' });
    await manager.settle();

    expect(manager.query('paid_orders')).toEqual([
      { id: '1', total: 100 },
    ]);
  });

  it('refreshes when record leaves filter (old matches)', async () => {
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

    // 'paid' → 'refunded' — old matches → relevant
    await store.bucket('orders').update('1', { status: 'refunded' });
    await manager.settle();

    expect(manager.query('paid_orders')).toEqual([]);
  });
});

// ── Complex filters always treated as relevant ──────────────────────────

describe('Delta filtering — complex filters are always relevant', () => {
  it('treats $gt operator as always relevant', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 500 });

    await manager.define({
      name: 'big_orders',
      from: { o: 'orders' },
      where: { 'o.total': { $gt: 100 } },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('big_orders', (data) => received.push(data));

    // Even though total=50 wouldn't match $gt:100, delta filtering can't reason
    // about $gt statically — must treat as relevant and trigger refresh
    await store.bucket('orders').insert({ id: '2', status: 'new', total: 50 });
    await manager.settle();

    expect(received).toHaveLength(1);
  });

  it('treats $or at top level as always relevant', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'mixed_orders',
      from: { o: 'orders' },
      where: {
        $or: [
          { 'o.status': 'paid' },
          { 'o.status': 'shipped' },
        ],
      },
      select: { id: 'o.id', status: 'o.status' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('mixed_orders', (data) => received.push(data));

    await store.bucket('orders').insert({ id: '2', status: 'cancelled', total: 0 });
    await manager.settle();

    // $or → always relevant → refresh triggered
    expect(received).toHaveLength(1);
  });

  it('handles $eq operator as simple equality', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'paid_eq',
      from: { o: 'orders' },
      where: { 'o.status': { $eq: 'paid' } },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('paid_eq', (data) => received.push(data));

    // 'pending' doesn't match {$eq: 'paid'} → should be skipped
    await store.bucket('orders').insert({ id: '2', status: 'pending', total: 200 });
    await manager.settle();

    expect(received).toHaveLength(0);
  });
});

// ── No filter → always refresh ──────────────────────────────────────────

describe('Delta filtering — no filter', () => {
  it('always refreshes when view has no where clause', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({ id: '1', status: 'paid', total: 100 });

    await manager.define({
      name: 'all_orders',
      from: { o: 'orders' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('all_orders', (data) => received.push(data));

    await store.bucket('orders').insert({ id: '2', status: 'pending', total: 200 });
    await manager.settle();

    expect(received).toHaveLength(1);
    expect(received[0]).toHaveLength(2);
  });
});

// ── Multi-field filter ──────────────────────────────────────────────────

describe('Delta filtering — multi-field filter', () => {
  it('skips insert that fails one of multiple equality conditions', async () => {
    await defineOrdersBucket();

    await store.bucket('orders').insert({
      id: '1', status: 'paid', total: 100, region: 'EU',
    });

    await manager.define({
      name: 'paid_eu',
      from: { o: 'orders' },
      where: { 'o.status': 'paid', 'o.region': 'EU' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('paid_eu', (data) => received.push(data));

    // 'paid' + 'US' → region doesn't match → skip
    await store.bucket('orders').insert({
      id: '2', status: 'paid', total: 200, region: 'US',
    });
    await manager.settle();

    expect(received).toHaveLength(0);
  });

  it('refreshes when insert matches all equality conditions', async () => {
    await defineOrdersBucket();

    await manager.define({
      name: 'paid_eu',
      from: { o: 'orders' },
      where: { 'o.status': 'paid', 'o.region': 'EU' },
      select: { id: 'o.id', total: 'o.total' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('paid_eu', (data) => received.push(data));

    await store.bucket('orders').insert({
      id: '1', status: 'paid', total: 100, region: 'EU',
    });
    await manager.settle();

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual([{ id: '1', total: 100 }]);
  });
});
