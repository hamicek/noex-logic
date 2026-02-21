import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Store } from '@hamicek/noex-store';
import {
  createEvaluator,
  ViewManager,
  selectStrategy,
  JoinIndex,
} from '../../src/index.js';
import type { ExpressionEvaluator } from '../../src/expr/index.js';
import type { DerivedViewDefinition } from '../../src/views/types.js';

// ── Strategy Selection ────────────────────────────────────────────────────

describe('selectStrategy — join views', () => {
  it('returns incremental-join for multiple sources without groupBy', () => {
    const def: DerivedViewDefinition = {
      name: 'v',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      select: { id: 'i.id', name: 'c.name' },
    };
    expect(selectStrategy(def)).toBe('incremental-join');
  });

  it('returns full for multiple sources with groupBy', () => {
    const def: DerivedViewDefinition = {
      name: 'v',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      groupBy: 'c.id',
      select: { name: 'c.name', total: { $sum: 'i.total' } },
    };
    expect(selectStrategy(def)).toBe('full');
  });

  it('returns full for multiple sources with view ref', () => {
    const def: DerivedViewDefinition = {
      name: 'v',
      from: { a: '@other', c: 'customers' },
      select: { id: 'a.id' },
    };
    expect(selectStrategy(def)).toBe('full');
  });
});

// ── JoinIndex unit tests ──────────────────────────────────────────────────

describe('JoinIndex', () => {
  it('builds from records and supports lookup', () => {
    const index = new JoinIndex('c', 'id', 'id');
    index.buildFrom([
      { id: 'c1', name: 'Alice' },
      { id: 'c2', name: 'Bob' },
    ]);

    expect(index.size).toBe(2);
    expect(index.lookup('c1')).toEqual([{ id: 'c1', name: 'Alice' }]);
    expect(index.lookup('c3')).toEqual([]);
  });

  it('adds and removes records', () => {
    const index = new JoinIndex('c', 'id', 'id');
    index.addRecord({ id: 'c1', name: 'Alice' });
    expect(index.size).toBe(1);

    const removed = index.removeRecord('c1');
    expect(removed).toEqual({ id: 'c1', name: 'Alice' });
    expect(index.size).toBe(0);
    expect(index.lookup('c1')).toEqual([]);
  });

  it('handles multiple records with same join value', () => {
    const index = new JoinIndex('i', 'customerId', 'id');
    index.addRecord({ id: 'i1', customerId: 'c1', total: 100 });
    index.addRecord({ id: 'i2', customerId: 'c1', total: 200 });

    const matches = index.lookup('c1');
    expect(matches).toHaveLength(2);
  });

  it('getRecord returns specific record by source key', () => {
    const index = new JoinIndex('c', 'id', 'id');
    index.addRecord({ id: 'c1', name: 'Alice' });

    expect(index.getRecord('c1')).toEqual({ id: 'c1', name: 'Alice' });
    expect(index.getRecord('c99')).toBeUndefined();
  });
});

// ── Incremental Join Integration Tests ────────────────────────────────────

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

async function defineJoinedView(): Promise<void> {
  await manager.define({
    name: 'invoice_details',
    from: { i: 'invoices', c: 'customers' },
    join: { 'i.customerId': 'c.id' },
    select: {
      invoiceId: 'i.id',
      customerName: 'c.name',
      total: 'i.total',
    },
    reactive: true,
  });
}

// ── Insert into left table (invoices) ────────────────────────────────────

describe('Incremental join — insert into left table', () => {
  it('produces joined row when matching partner exists', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100 });

    await defineJoinedView();

    expect(manager.query('invoice_details')).toEqual([
      { invoiceId: 'i1', customerName: 'Alice', total: 100 },
    ]);

    // Insert another invoice for same customer
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c1', total: 200 });
    await manager.settle();

    expect(manager.query('invoice_details')).toHaveLength(2);
    expect(manager.query('invoice_details')).toEqual(
      expect.arrayContaining([
        { invoiceId: 'i1', customerName: 'Alice', total: 100 },
        { invoiceId: 'i2', customerName: 'Alice', total: 200 },
      ]),
    );
  });

  it('produces no result when no matching partner exists', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100 });

    await defineJoinedView();

    // Insert invoice with non-existent customer
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c99', total: 300 });
    await manager.settle();

    // Only the original should remain
    expect(manager.query('invoice_details')).toEqual([
      { invoiceId: 'i1', customerName: 'Alice', total: 100 },
    ]);
  });
});

// ── Insert into right table (customers) ──────────────────────────────────

describe('Incremental join — insert into right table', () => {
  it('produces joined rows for existing invoices', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100 });
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c2', total: 200 });

    await defineJoinedView();

    // i2 has no matching customer yet
    expect(manager.query('invoice_details')).toEqual([
      { invoiceId: 'i1', customerName: 'Alice', total: 100 },
    ]);

    // Insert the missing customer
    await store.bucket('customers').insert({ id: 'c2', name: 'Bob' });
    await manager.settle();

    expect(manager.query('invoice_details')).toHaveLength(2);
    expect(manager.query('invoice_details')).toEqual(
      expect.arrayContaining([
        { invoiceId: 'i1', customerName: 'Alice', total: 100 },
        { invoiceId: 'i2', customerName: 'Bob', total: 200 },
      ]),
    );
  });
});

// ── Delete ────────────────────────────────────────────────────────────────

describe('Incremental join — delete', () => {
  it('removes joined rows when left record is deleted', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100 });
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c1', total: 200 });

    await defineJoinedView();
    expect(manager.query('invoice_details')).toHaveLength(2);

    await store.bucket('invoices').delete('i1');
    await manager.settle();

    expect(manager.query('invoice_details')).toEqual([
      { invoiceId: 'i2', customerName: 'Alice', total: 200 },
    ]);
  });

  it('removes all joined rows when right record is deleted', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100 });
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c1', total: 200 });

    await defineJoinedView();
    expect(manager.query('invoice_details')).toHaveLength(2);

    // Deleting customer removes all joined rows referencing it
    await store.bucket('customers').delete('c1');
    await manager.settle();

    expect(manager.query('invoice_details')).toEqual([]);
  });
});

// ── Update ────────────────────────────────────────────────────────────────

describe('Incremental join — update', () => {
  it('updates output when left record changes non-join field', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100 });

    await defineJoinedView();

    await store.bucket('invoices').update('i1', { total: 999 });
    await manager.settle();

    expect(manager.query('invoice_details')).toEqual([
      { invoiceId: 'i1', customerName: 'Alice', total: 999 },
    ]);
  });

  it('updates output when right record changes', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100 });

    await defineJoinedView();

    await store.bucket('customers').update('c1', { name: 'Alicia' });
    await manager.settle();

    expect(manager.query('invoice_details')).toEqual([
      { invoiceId: 'i1', customerName: 'Alicia', total: 100 },
    ]);
  });

  it('moves row when join key changes', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('customers').insert({ id: 'c2', name: 'Bob' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100 });

    await defineJoinedView();

    expect(manager.query('invoice_details')).toEqual([
      { invoiceId: 'i1', customerName: 'Alice', total: 100 },
    ]);

    // Change invoice's customerId from c1 to c2
    await store.bucket('invoices').update('i1', { customerId: 'c2' });
    await manager.settle();

    expect(manager.query('invoice_details')).toEqual([
      { invoiceId: 'i1', customerName: 'Bob', total: 100 },
    ]);
  });
});

// ── Subscriber notification ──────────────────────────────────────────────

describe('Incremental join — subscribers', () => {
  it('notifies subscribers after incremental insert', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });

    await defineJoinedView();

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('invoice_details', (data) => received.push(data));

    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100 });
    await manager.settle();

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual([
      { invoiceId: 'i1', customerName: 'Alice', total: 100 },
    ]);
  });

  it('notifies subscribers after incremental delete', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100 });
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c1', total: 200 });

    await defineJoinedView();

    const received: Record<string, unknown>[][] = [];
    manager.subscribe('invoice_details', (data) => received.push(data));

    await store.bucket('invoices').delete('i1');
    await manager.settle();

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual([
      { invoiceId: 'i2', customerName: 'Alice', total: 200 },
    ]);
  });
});

// ── Filter with join ─────────────────────────────────────────────────────

describe('Incremental join — with filter', () => {
  it('respects where filter on incremental insert', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 100, status: 'paid' });

    await manager.define({
      name: 'paid_invoice_details',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      where: { 'i.status': 'paid' },
      select: {
        invoiceId: 'i.id',
        customerName: 'c.name',
        total: 'i.total',
      },
      reactive: true,
    });

    expect(manager.query('paid_invoice_details')).toEqual([
      { invoiceId: 'i1', customerName: 'Alice', total: 100 },
    ]);

    // Insert a 'pending' invoice — should not appear in view
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c1', total: 500, status: 'pending' });
    await manager.settle();

    expect(manager.query('paid_invoice_details')).toEqual([
      { invoiceId: 'i1', customerName: 'Alice', total: 100 },
    ]);

    // Insert a 'paid' invoice — should appear
    await store.bucket('invoices').insert({ id: 'i3', customerId: 'c1', total: 300, status: 'paid' });
    await manager.settle();

    expect(manager.query('paid_invoice_details')).toHaveLength(2);
  });
});

// ── OrderBy + Limit ─────────────────────────────────────────────────────

describe('Incremental join — orderBy + limit', () => {
  it('maintains orderBy and limit after incremental changes', async () => {
    await defineInvoiceBuckets();

    await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
    await store.bucket('invoices').insert({ id: 'i1', customerId: 'c1', total: 300 });
    await store.bucket('invoices').insert({ id: 'i2', customerId: 'c1', total: 100 });

    await manager.define({
      name: 'top_invoices',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      select: {
        invoiceId: 'i.id',
        total: 'i.total',
      },
      orderBy: [{ field: 'total', direction: 'desc' }],
      limit: 2,
      reactive: true,
    });

    expect(manager.query('top_invoices')).toEqual([
      { invoiceId: 'i1', total: 300 },
      { invoiceId: 'i2', total: 100 },
    ]);

    // Insert one with total=200 — should push out total=100
    await store.bucket('invoices').insert({ id: 'i3', customerId: 'c1', total: 200 });
    await manager.settle();

    expect(manager.query('top_invoices')).toEqual([
      { invoiceId: 'i1', total: 300 },
      { invoiceId: 'i3', total: 200 },
    ]);
  });
});
