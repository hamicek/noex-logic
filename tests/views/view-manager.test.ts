import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Store } from '@hamicek/noex-store';
import {
  createEvaluator,
  ViewManager,
  ViewError,
  CyclicViewDependencyError,
} from '../../src/index.js';
import type { ExpressionEvaluator } from '../../src/expr/index.js';

let store: Store;
let evaluator: ExpressionEvaluator;
let manager: ViewManager;

async function defineInvoiceBuckets(): Promise<void> {
  await store.defineBucket('invoices', {
    key: 'id',
    schema: {
      id: { type: 'string', required: true },
      customerId: { type: 'string', required: true },
      total: { type: 'number', required: true },
      status: { type: 'string' },
    },
  });
  await store.defineBucket('customers', {
    key: 'id',
    schema: {
      id: { type: 'string', required: true },
      name: { type: 'string', required: true },
    },
  });
}

async function defineJournalBuckets(): Promise<void> {
  await store.defineBucket('journal_entries', {
    key: 'id',
    schema: {
      id: { type: 'string', required: true },
      accountId: { type: 'string', required: true },
      debit: { type: 'number', required: true },
      credit: { type: 'number', required: true },
    },
  });
  await store.defineBucket('accounts', {
    key: 'id',
    schema: {
      id: { type: 'string', required: true },
      name: { type: 'string', required: true },
    },
  });
}

beforeEach(async () => {
  store = await Store.start();
  evaluator = createEvaluator();
  manager = new ViewManager(store, evaluator);
});

afterEach(async () => {
  await manager.destroy();
  await store.stop();
});

// ── Basic define & query ──────────────────────────────────────────────────

describe('ViewManager — define & query', () => {
  it('defines a simple view and queries it', async () => {
    await store.defineBucket('users', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        name: { type: 'string', required: true },
        email: { type: 'string', required: true },
      },
    });

    await store.bucket('users').insert({ id: '1', name: 'Alice', email: 'alice@test.com' });
    await store.bucket('users').insert({ id: '2', name: 'Bob', email: 'bob@test.com' });

    await manager.define({
      name: 'user_list',
      from: { u: 'users' },
      select: { name: 'u.name', email: 'u.email' },
    });

    const result = manager.query('user_list');
    expect(result).toEqual([
      { name: 'Alice', email: 'alice@test.com' },
      { name: 'Bob', email: 'bob@test.com' },
    ]);
  });

  it('throws when defining duplicate view', async () => {
    await store.defineBucket('users', {
      key: 'id',
      schema: { id: { type: 'string', required: true } },
    });

    await manager.define({
      name: 'v',
      from: { u: 'users' },
      select: { id: 'u.id' },
    });

    await expect(
      manager.define({
        name: 'v',
        from: { u: 'users' },
        select: { id: 'u.id' },
      }),
    ).rejects.toThrow(ViewError);
  });

  it('throws when querying non-existent view', () => {
    expect(() => manager.query('nonexistent')).toThrow(ViewError);
  });

  it('returns empty results for empty bucket', async () => {
    await store.defineBucket('empty', {
      key: 'id',
      schema: { id: { type: 'string', required: true } },
    });

    await manager.define({
      name: 'v',
      from: { e: 'empty' },
      select: { id: 'e.id' },
    });

    expect(manager.query('v')).toEqual([]);
  });

  it('returns empty results for non-existent bucket', async () => {
    await manager.define({
      name: 'v',
      from: { e: 'nonexistent_bucket' },
      select: { id: 'e.id' },
    });

    expect(manager.query('v')).toEqual([]);
  });
});

// ── Inner join ────────────────────────────────────────────────────────────

describe('ViewManager — join', () => {
  it('joins two buckets', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('customers').insert({ id: 'c2', name: 'Bob' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 1000, status: 'paid' });
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c2', total: 2000, status: 'pending' });

    await manager.define({
      name: 'invoice_details',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      select: {
        invoiceId: 'i.id',
        customerName: 'c.name',
        total: 'i.total',
      },
    });

    const result = manager.query('invoice_details');
    expect(result).toHaveLength(2);
    expect(result).toEqual(
      expect.arrayContaining([
        { invoiceId: 'i1', customerName: 'Alice', total: 1000 },
        { invoiceId: 'i2', customerName: 'Bob', total: 2000 },
      ]),
    );
  });

  it('joins with where filter', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 1000, status: 'paid' });
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c1', total: 500, status: 'pending' });

    await manager.define({
      name: 'paid_invoices',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      where: { 'i.status': 'paid' },
      select: {
        invoiceId: 'i.id',
        total: 'i.total',
      },
    });

    const result = manager.query('paid_invoices');
    expect(result).toEqual([{ invoiceId: 'i1', total: 1000 }]);
  });
});

// ── GroupBy + Aggregation ─────────────────────────────────────────────────

describe('ViewManager — groupBy + aggregation', () => {
  it('groups and aggregates from a single bucket', async () => {
    await defineJournalBuckets();

    await store.bucket('journal_entries').insert({ id: '1', accountId: 'a1', debit: 100, credit: 0 });
    await store.bucket('journal_entries').insert({ id: '2', accountId: 'a1', debit: 200, credit: 0 });
    await store.bucket('journal_entries').insert({ id: '3', accountId: 'a2', debit: 0, credit: 150 });

    await manager.define({
      name: 'account_totals',
      from: { je: 'journal_entries' },
      groupBy: 'je.accountId',
      select: {
        accountId: 'je.accountId',
        totalDebit: { $sum: 'je.debit' },
        totalCredit: { $sum: 'je.credit' },
        count: { $count: '*' },
      },
    });

    const result = manager.query('account_totals');
    expect(result).toEqual([
      { accountId: 'a1', totalDebit: 300, totalCredit: 0, count: 2 },
      { accountId: 'a2', totalDebit: 0, totalCredit: 150, count: 1 },
    ]);
  });

  it('groups across joined buckets', async () => {
    await defineJournalBuckets();

    await store.bucket('accounts').insert({ id: 'a1', name: 'Cash' });
    await store.bucket('accounts').insert({ id: 'a2', name: 'Revenue' });
    await store.bucket('journal_entries').insert({ id: '1', accountId: 'a1', debit: 100, credit: 0 });
    await store.bucket('journal_entries').insert({ id: '2', accountId: 'a2', debit: 0, credit: 100 });

    await manager.define({
      name: 'named_totals',
      from: { je: 'journal_entries', a: 'accounts' },
      join: { 'je.accountId': 'a.id' },
      groupBy: 'je.accountId',
      select: {
        accountName: 'a.name',
        balance: { $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }] },
      },
    });

    const result = manager.query('named_totals');
    expect(result).toEqual([
      { accountName: 'Cash', balance: 100 },
      { accountName: 'Revenue', balance: -100 },
    ]);
  });
});

// ── Expressions in select ─────────────────────────────────────────────────

describe('ViewManager — expressions', () => {
  it('evaluates expression in select', async () => {
    await store.defineBucket('items', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        qty: { type: 'number', required: true },
        price: { type: 'number', required: true },
      },
    });

    await store.bucket('items').insert({ id: '1', qty: 5, price: 100 });
    await store.bucket('items').insert({ id: '2', qty: 3, price: 50 });

    await manager.define({
      name: 'item_totals',
      from: { i: 'items' },
      select: {
        id: 'i.id',
        total: { $multiply: ['$i.qty', '$i.price'] },
      },
    });

    const result = manager.query('item_totals');
    expect(result).toEqual([
      { id: '1', total: 500 },
      { id: '2', total: 150 },
    ]);
  });
});

// ── OrderBy + Limit ───────────────────────────────────────────────────────

describe('ViewManager — orderBy + limit', () => {
  it('applies orderBy and limit', async () => {
    await store.defineBucket('products', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        name: { type: 'string', required: true },
        price: { type: 'number', required: true },
      },
    });

    await store.bucket('products').insert({ id: '1', name: 'A', price: 30 });
    await store.bucket('products').insert({ id: '2', name: 'B', price: 10 });
    await store.bucket('products').insert({ id: '3', name: 'C', price: 20 });

    await manager.define({
      name: 'cheapest',
      from: { p: 'products' },
      select: { name: 'p.name', price: 'p.price' },
      orderBy: [{ field: 'price', direction: 'asc' }],
      limit: 2,
    });

    const result = manager.query('cheapest');
    expect(result).toEqual([
      { name: 'B', price: 10 },
      { name: 'C', price: 20 },
    ]);
  });
});

// ── View-to-view reference ────────────────────────────────────────────────

describe('ViewManager — view-to-view reference', () => {
  it('references another view as data source', async () => {
    await defineJournalBuckets();

    await store.bucket('accounts').insert({ id: 'a1', name: 'Cash' });
    await store.bucket('accounts').insert({ id: 'a2', name: 'Revenue' });
    await store.bucket('journal_entries').insert({ id: '1', accountId: 'a1', debit: 500, credit: 0 });
    await store.bucket('journal_entries').insert({ id: '2', accountId: 'a2', debit: 0, credit: 300 });

    // First view: account balances
    await manager.define({
      name: 'account_balances',
      from: { je: 'journal_entries', a: 'accounts' },
      join: { 'je.accountId': 'a.id' },
      groupBy: 'je.accountId',
      select: {
        accountName: 'a.name',
        balance: { $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }] },
      },
    });

    // Second view: referencing the first
    await manager.define({
      name: 'positive_balances',
      from: { ab: '@account_balances' },
      where: { 'ab.balance': { $gt: 0 } },
      select: {
        accountName: 'ab.accountName',
        balance: 'ab.balance',
      },
    });

    const result = manager.query('positive_balances');
    expect(result).toEqual([{ accountName: 'Cash', balance: 500 }]);
  });

  it('throws on non-existent view reference', async () => {
    await expect(
      manager.define({
        name: 'v',
        from: { ab: '@nonexistent' },
        select: { x: 'ab.x' },
      }),
    ).rejects.toThrow(ViewError);
  });
});

// ── Cyclic dependency detection ───────────────────────────────────────────

describe('ViewManager — cycle detection', () => {
  it('rejects self-referencing view', async () => {
    await expect(
      manager.define({
        name: 'self_ref',
        from: { s: '@self_ref' },
        select: { id: 's.id' },
      }),
    ).rejects.toThrow(CyclicViewDependencyError);
  });

  it('allows valid chain without cycles', async () => {
    await store.defineBucket('data', {
      key: 'id',
      schema: { id: { type: 'string', required: true } },
    });

    await store.bucket('data').insert({ id: '1' });

    await manager.define({
      name: 'view_a',
      from: { d: 'data' },
      select: { id: 'd.id' },
    });

    await manager.define({
      name: 'view_b',
      from: { a: '@view_a' },
      select: { id: 'a.id' },
    });

    await manager.define({
      name: 'view_c',
      from: { b: '@view_b' },
      select: { id: 'b.id' },
    });

    expect(manager.list()).toHaveLength(3);
  });
});

// ── Reactivity ────────────────────────────────────────────────────────────

describe('ViewManager — reactivity', () => {
  it('auto-refreshes on insert', async () => {
    await store.defineBucket('users', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        name: { type: 'string', required: true },
      },
    });

    await store.bucket('users').insert({ id: '1', name: 'Alice' });

    await manager.define({
      name: 'user_names',
      from: { u: 'users' },
      select: { name: 'u.name' },
      reactive: true,
    });

    expect(manager.query('user_names')).toEqual([{ name: 'Alice' }]);

    // Insert triggers refresh
    await store.bucket('users').insert({ id: '2', name: 'Bob' });
    await manager.settle();

    expect(manager.query('user_names')).toEqual([
      { name: 'Alice' },
      { name: 'Bob' },
    ]);
  });

  it('auto-refreshes on update', async () => {
    await store.defineBucket('users', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        name: { type: 'string', required: true },
      },
    });

    await store.bucket('users').insert({ id: '1', name: 'Alice' });

    await manager.define({
      name: 'user_names',
      from: { u: 'users' },
      select: { name: 'u.name' },
      reactive: true,
    });

    await store.bucket('users').update('1', { name: 'Alicia' });
    await manager.settle();

    expect(manager.query('user_names')).toEqual([{ name: 'Alicia' }]);
  });

  it('auto-refreshes on delete', async () => {
    await store.defineBucket('users', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        name: { type: 'string', required: true },
      },
    });

    await store.bucket('users').insert({ id: '1', name: 'Alice' });
    await store.bucket('users').insert({ id: '2', name: 'Bob' });

    await manager.define({
      name: 'user_names',
      from: { u: 'users' },
      select: { name: 'u.name' },
      reactive: true,
    });

    await store.bucket('users').delete('2');
    await manager.settle();

    expect(manager.query('user_names')).toEqual([{ name: 'Alice' }]);
  });

  it('refreshes joined view on either source change', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100, status: 'paid' });

    await manager.define({
      name: 'invoice_details',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      select: {
        customerName: 'c.name',
        total: 'i.total',
      },
      reactive: true,
    });

    // Update customer name
    await store.bucket('customers').update('c1', { name: 'Alicia' });
    await manager.settle();

    expect(manager.query('invoice_details')).toEqual([
      { customerName: 'Alicia', total: 100 },
    ]);

    // Add new invoice
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c1', total: 200, status: 'pending' });
    await manager.settle();

    expect(manager.query('invoice_details')).toHaveLength(2);
  });

  it('does not refresh non-reactive views', async () => {
    await store.defineBucket('users', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        name: { type: 'string', required: true },
      },
    });

    await store.bucket('users').insert({ id: '1', name: 'Alice' });

    await manager.define({
      name: 'user_names',
      from: { u: 'users' },
      select: { name: 'u.name' },
      reactive: false,
    });

    await store.bucket('users').insert({ id: '2', name: 'Bob' });
    await store.settle();

    // Non-reactive: should still show old data
    expect(manager.query('user_names')).toEqual([{ name: 'Alice' }]);
  });
});

// ── Subscribe ─────────────────────────────────────────────────────────────

describe('ViewManager — subscribe', () => {
  it('notifies subscriber on data change', async () => {
    await store.defineBucket('users', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        name: { type: 'string', required: true },
      },
    });

    await store.bucket('users').insert({ id: '1', name: 'Alice' });

    await manager.define({
      name: 'user_names',
      from: { u: 'users' },
      select: { name: 'u.name' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('user_names', (data) => {
      received.push(data);
    });

    await store.bucket('users').insert({ id: '2', name: 'Bob' });
    await manager.settle();

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual([{ name: 'Alice' }, { name: 'Bob' }]);
  });

  it('unsubscribe stops notifications', async () => {
    await store.defineBucket('users', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        name: { type: 'string', required: true },
      },
    });

    await manager.define({
      name: 'v',
      from: { u: 'users' },
      select: { name: 'u.name' },
      reactive: true,
    });

    const received: Record<string, unknown>[][] = [];
    const unsub = manager.subscribe('v', (data) => {
      received.push(data);
    });

    unsub();

    await store.bucket('users').insert({ id: '1', name: 'Alice' });
    await manager.settle();

    expect(received).toHaveLength(0);
  });

  it('throws on subscribing to non-existent view', () => {
    expect(() => manager.subscribe('nonexistent', () => {})).toThrow(ViewError);
  });
});

// ── Drop ──────────────────────────────────────────────────────────────────

describe('ViewManager — drop', () => {
  it('drops an existing view', async () => {
    await store.defineBucket('users', {
      key: 'id',
      schema: { id: { type: 'string', required: true } },
    });

    await manager.define({
      name: 'v',
      from: { u: 'users' },
      select: { id: 'u.id' },
    });

    expect(manager.drop('v')).toBe(true);
    expect(() => manager.query('v')).toThrow(ViewError);
  });

  it('returns false for non-existent view', () => {
    expect(manager.drop('nonexistent')).toBe(false);
  });

  it('stops reactivity after drop', async () => {
    await store.defineBucket('users', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        name: { type: 'string', required: true },
      },
    });

    await manager.define({
      name: 'v',
      from: { u: 'users' },
      select: { name: 'u.name' },
      reactive: true,
    });

    manager.drop('v');

    // Should not throw despite insert
    await store.bucket('users').insert({ id: '1', name: 'Alice' });
    await store.settle();
  });
});

// ── Explain ───────────────────────────────────────────────────────────────

describe('ViewManager — explain', () => {
  it('returns view explanation', async () => {
    await defineInvoiceBuckets();

    await manager.define({
      name: 'invoice_details',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      where: { 'i.status': 'paid' },
      select: {
        invoiceId: 'i.id',
        customerName: 'c.name',
      },
    });

    const explanation = manager.explain('invoice_details');

    expect(explanation.name).toBe('invoice_details');
    expect(explanation.sources).toEqual({ i: 'invoices', c: 'customers' });
    expect(explanation.joins).toEqual({ 'i.customerId': 'c.id' });
    expect(explanation.filters).toEqual({ 'i.status': 'paid' });
    expect(explanation.groupBy).toEqual([]);
    expect(explanation.dependencies).toEqual([]);
  });

  it('includes view dependencies', async () => {
    await store.defineBucket('data', {
      key: 'id',
      schema: { id: { type: 'string', required: true } },
    });

    await manager.define({
      name: 'base_view',
      from: { d: 'data' },
      select: { id: 'd.id' },
    });

    await manager.define({
      name: 'derived_view',
      from: { b: '@base_view' },
      select: { id: 'b.id' },
    });

    const explanation = manager.explain('derived_view');
    expect(explanation.dependencies).toEqual(['base_view']);
  });

  it('throws on non-existent view', () => {
    expect(() => manager.explain('nonexistent')).toThrow(ViewError);
  });
});

// ── List ──────────────────────────────────────────────────────────────────

describe('ViewManager — list', () => {
  it('lists all defined views', async () => {
    await store.defineBucket('data', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        value: { type: 'number' },
      },
    });

    await store.bucket('data').insert({ id: '1', value: 10 });

    await manager.define({
      name: 'view_a',
      from: { d: 'data' },
      select: { id: 'd.id' },
      reactive: true,
    });

    await manager.define({
      name: 'view_b',
      from: { d: 'data' },
      select: { value: 'd.value' },
    });

    const list = manager.list();
    expect(list).toHaveLength(2);
    expect(list).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'view_a', reactive: true, resultCount: 1 }),
        expect.objectContaining({ name: 'view_b', reactive: false, resultCount: 1 }),
      ]),
    );
  });

  it('returns empty list initially', () => {
    expect(manager.list()).toEqual([]);
  });
});

// ── Get ───────────────────────────────────────────────────────────────────

describe('ViewManager — get', () => {
  it('returns definition for existing view', async () => {
    await store.defineBucket('data', {
      key: 'id',
      schema: { id: { type: 'string', required: true } },
    });

    const def = {
      name: 'v',
      from: { d: 'data' },
      select: { id: 'd.id' },
    };
    await manager.define(def);

    expect(manager.get('v')).toEqual(def);
  });

  it('returns undefined for non-existent view', () => {
    expect(manager.get('nonexistent')).toBeUndefined();
  });
});

// ── Validation ────────────────────────────────────────────────────────────

describe('ViewManager — validation', () => {
  it('rejects join referencing unknown alias', async () => {
    await store.defineBucket('data', {
      key: 'id',
      schema: { id: { type: 'string', required: true } },
    });

    await expect(
      manager.define({
        name: 'v',
        from: { d: 'data' },
        join: { 'x.field': 'd.id' },
        select: { id: 'd.id' },
      }),
    ).rejects.toThrow(ViewError);
  });
});

// ── Destroy ───────────────────────────────────────────────────────────────

describe('ViewManager — destroy', () => {
  it('cleans up all views', async () => {
    await store.defineBucket('data', {
      key: 'id',
      schema: { id: { type: 'string', required: true } },
    });

    await manager.define({
      name: 'v1',
      from: { d: 'data' },
      select: { id: 'd.id' },
      reactive: true,
    });

    await manager.define({
      name: 'v2',
      from: { d: 'data' },
      select: { id: 'd.id' },
    });

    await manager.destroy();

    expect(manager.list()).toEqual([]);
    expect(() => manager.query('v1')).toThrow(ViewError);
    expect(() => manager.query('v2')).toThrow(ViewError);
  });
});
