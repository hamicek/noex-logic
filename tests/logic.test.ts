import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Store } from '@hamicek/noex-store';
import { MemoryAdapter } from '@hamicek/noex';
import {
  Logic,
  ConstraintViolationError,
} from '../src/index.js';

describe('Logic', () => {
  let store: Store;
  let logic: Logic;

  beforeEach(async () => {
    store = await Store.start();
    logic = await Logic.start({ store });
  });

  afterEach(async () => {
    await logic.destroy();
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
      },
    });
  }

  async function defineInvoicesBucket(): Promise<void> {
    await store.defineBucket('invoices', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        customerId: { type: 'string' },
        total: { type: 'number' },
        issueDate: { type: 'string' },
        dueDate: { type: 'string' },
        status: { type: 'string' },
      },
    });
  }

  async function defineCustomersBucket(): Promise<void> {
    await store.defineBucket('customers', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        name: { type: 'string' },
      },
    });
  }

  async function defineTransactionsBucket(): Promise<void> {
    await store.defineBucket('transactions', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        txRef: { type: 'string', required: true },
        debit: { type: 'number', required: true },
        credit: { type: 'number', required: true },
      },
    });
  }

  // ── Logic.start() ────────────────────────────────────────────────

  describe('start', () => {
    it('starts without persistence', async () => {
      expect(logic).toBeDefined();
      expect(logic.listComputed()).toEqual([]);
      expect(logic.listViews()).toEqual([]);
      expect(logic.listConstraints()).toEqual([]);
    });

    it('starts with persistence adapter', async () => {
      await logic.destroy();
      const adapter = new MemoryAdapter();
      logic = await Logic.start({ store, persistence: adapter });
      expect(logic).toBeDefined();
    });
  });

  // ── Computed Fields via Logic ────────────────────────────────────

  describe('computed fields', () => {
    it('defines and recomputes a computed field on insert', async () => {
      await defineItemsBucket();
      await logic.defineComputed('items', {
        total: {
          depends: ['quantity', 'unitPrice'],
          expr: { $multiply: ['$quantity', '$unitPrice'] },
        },
      });
      await logic.settle();

      await store.bucket('items').insert({
        id: 'i1',
        quantity: 3,
        unitPrice: 100,
      });
      await logic.settle();

      const record = await store.bucket('items').get('i1');
      expect(record?.total).toBe(300);
    });

    it('recomputes on update', async () => {
      await defineItemsBucket();
      await logic.defineComputed('items', {
        total: {
          depends: ['quantity', 'unitPrice'],
          expr: { $multiply: ['$quantity', '$unitPrice'] },
        },
      });

      await store.bucket('items').insert({
        id: 'i1',
        quantity: 2,
        unitPrice: 50,
      });
      await logic.settle();
      expect((await store.bucket('items').get('i1'))?.total).toBe(100);

      await store.bucket('items').update('i1', { quantity: 5 });
      await logic.settle();
      expect((await store.bucket('items').get('i1'))?.total).toBe(250);
    });

    it('drops computed fields', async () => {
      await defineItemsBucket();
      await logic.defineComputed('items', {
        total: {
          depends: ['quantity', 'unitPrice'],
          expr: { $multiply: ['$quantity', '$unitPrice'] },
        },
      });
      await logic.settle();

      expect(await logic.dropComputed('items')).toBe(true);
      expect(logic.getComputed('items')).toBeUndefined();
      expect(logic.listComputed()).toEqual([]);
    });

    it('returns false when dropping non-existent computed fields', async () => {
      expect(await logic.dropComputed('nonexistent')).toBe(false);
    });

    it('lists computed field configurations', async () => {
      await defineItemsBucket();
      await logic.defineComputed('items', {
        total: {
          depends: ['quantity', 'unitPrice'],
          expr: { $multiply: ['$quantity', '$unitPrice'] },
        },
      });

      const configs = logic.listComputed();
      expect(configs).toHaveLength(1);
      expect(configs[0]!.bucket).toBe('items');
    });

    it('gets computed field config by bucket', async () => {
      await defineItemsBucket();
      await logic.defineComputed('items', {
        total: {
          depends: ['quantity', 'unitPrice'],
          expr: { $multiply: ['$quantity', '$unitPrice'] },
        },
      });

      const config = logic.getComputed('items');
      expect(config).toBeDefined();
      expect(config!.fields.total).toBeDefined();
    });
  });

  // ── Derived Views via Logic ──────────────────────────────────────

  describe('derived views', () => {
    it('defines a view and queries it', async () => {
      await defineInvoicesBucket();
      await defineCustomersBucket();

      await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
      await store.bucket('invoices').insert({
        id: 'inv1',
        customerId: 'c1',
        total: 500,
        status: 'paid',
      });

      await logic.defineView({
        name: 'invoice_details',
        from: { i: 'invoices', c: 'customers' },
        join: { 'i.customerId': 'c.id' },
        select: {
          invoiceId: 'i.id',
          customerName: 'c.name',
          total: 'i.total',
        },
      });

      const results = logic.queryView('invoice_details');
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        invoiceId: 'inv1',
        customerName: 'Alice',
        total: 500,
      });
    });

    it('drops a view', async () => {
      await defineInvoicesBucket();
      await logic.defineView({
        name: 'simple',
        from: { i: 'invoices' },
        select: { id: 'i.id' },
      });

      expect(await logic.dropView('simple')).toBe(true);
      expect(logic.listViews()).toEqual([]);
    });

    it('returns false when dropping non-existent view', async () => {
      expect(await logic.dropView('nonexistent')).toBe(false);
    });

    it('subscribes to reactive view changes', async () => {
      await defineInvoicesBucket();

      await logic.defineView({
        name: 'inv_list',
        from: { i: 'invoices' },
        select: { id: 'i.id', total: 'i.total' },
        reactive: true,
      });

      const updates: Record<string, unknown>[][] = [];
      const unsub = logic.subscribeView('inv_list', (data) => {
        updates.push(data);
      });

      await store.bucket('invoices').insert({ id: 'inv1', total: 100 });
      await logic.settle();

      expect(updates.length).toBeGreaterThanOrEqual(1);
      const last = updates[updates.length - 1]!;
      expect(last).toHaveLength(1);
      expect(last[0]).toMatchObject({ id: 'inv1', total: 100 });

      unsub();
    });

    it('explains a view', async () => {
      await defineInvoicesBucket();
      await defineCustomersBucket();

      await logic.defineView({
        name: 'inv_details',
        from: { i: 'invoices', c: 'customers' },
        join: { 'i.customerId': 'c.id' },
        select: { invoiceId: 'i.id', customerName: 'c.name' },
      });

      const explanation = logic.explainView('inv_details');
      expect(explanation.name).toBe('inv_details');
      expect(explanation.sources).toEqual({
        i: 'invoices',
        c: 'customers',
      });
      expect(explanation.joins).toEqual({ 'i.customerId': 'c.id' });
    });

    it('lists views', async () => {
      await defineInvoicesBucket();
      await logic.defineView({
        name: 'v1',
        from: { i: 'invoices' },
        select: { id: 'i.id' },
      });

      const views = logic.listViews();
      expect(views).toHaveLength(1);
      expect(views[0]!.name).toBe('v1');
    });
  });

  // ── Constraints via Logic ────────────────────────────────────────

  describe('constraints', () => {
    it('defines and validates a record-scope constraint', async () => {
      await logic.defineConstraint({
        name: 'positive_total',
        on: 'invoices',
        expr: { $gt: ['$total', 0] },
        message: 'Total must be positive',
      });

      expect(() =>
        logic.validateRecord('invoices', { id: '1', total: 100 }, 'insert'),
      ).not.toThrow();

      expect(() =>
        logic.validateRecord('invoices', { id: '2', total: -5 }, 'insert'),
      ).toThrow(ConstraintViolationError);
    });

    it('validates a group-scope constraint', async () => {
      await defineTransactionsBucket();

      await logic.defineConstraint({
        name: 'balanced',
        on: 'transactions',
        expr: { $eq: [{ $sum: 'debit' }, { $sum: 'credit' }] },
        message: 'Must balance',
        scope: 'group',
        groupBy: 'txRef',
      });

      await store.bucket('transactions').insert({
        id: 't1',
        txRef: 'TX1',
        debit: 100,
        credit: 0,
      });

      // Unbalanced
      await expect(
        logic.validateGroup(
          'transactions',
          { id: 't2', txRef: 'TX1', debit: 0, credit: 50 },
          'insert',
        ),
      ).rejects.toThrow(ConstraintViolationError);

      // Balanced
      await expect(
        logic.validateGroup(
          'transactions',
          { id: 't2', txRef: 'TX1', debit: 0, credit: 100 },
          'insert',
        ),
      ).resolves.not.toThrow();
    });

    it('drops a constraint', async () => {
      await logic.defineConstraint({
        name: 'c1',
        on: 'invoices',
        expr: { $gt: ['$total', 0] },
        message: 'msg',
      });

      expect(await logic.dropConstraint('c1')).toBe(true);
      expect(logic.getConstraint('c1')).toBeUndefined();

      // No longer enforced
      expect(() =>
        logic.validateRecord('invoices', { id: '1', total: -5 }, 'insert'),
      ).not.toThrow();
    });

    it('returns false when dropping non-existent constraint', async () => {
      expect(await logic.dropConstraint('nonexistent')).toBe(false);
    });

    it('lists constraints', async () => {
      await logic.defineConstraint({
        name: 'c1',
        on: 'invoices',
        expr: { $gt: ['$total', 0] },
        message: 'msg1',
      });
      await logic.defineConstraint({
        name: 'c2',
        on: 'invoices',
        expr: { $gte: ['$total', 0] },
        message: 'msg2',
      });

      expect(logic.listConstraints()).toHaveLength(2);
    });

    it('gets a constraint by name', async () => {
      await logic.defineConstraint({
        name: 'c1',
        on: 'invoices',
        expr: { $gt: ['$total', 0] },
        message: 'msg',
      });

      const c = logic.getConstraint('c1');
      expect(c).toBeDefined();
      expect(c!.name).toBe('c1');
      expect(c!.on).toBe('invoices');
    });
  });

  // ── Expression utility ───────────────────────────────────────────

  describe('expression utility', () => {
    it('evaluates an expression', () => {
      const result = logic.evaluateExpression(
        { $add: [10, 20] },
        { record: {} },
      );
      expect(result).toBe(30);
    });

    it('evaluates expression with field references', () => {
      const result = logic.evaluateExpression(
        { $multiply: ['$price', '$qty'] },
        { record: { price: 25, qty: 4 } },
      );
      expect(result).toBe(100);
    });

    it('validates an expression', () => {
      const valid = logic.validateExpression({ $add: [1, 2] });
      expect(valid.valid).toBe(true);
      expect(valid.errors).toHaveLength(0);
    });

    it('reports validation errors', () => {
      const invalid = logic.validateExpression({
        $unknown: 'x',
      } as any);
      expect(invalid.valid).toBe(false);
      expect(invalid.errors.length).toBeGreaterThan(0);
    });
  });

  // ── Complete flow ────────────────────────────────────────────────

  describe('complete flow', () => {
    it('computed + constraint + mutation flow', async () => {
      await defineItemsBucket();

      // Define computed field
      await logic.defineComputed('items', {
        total: {
          depends: ['quantity', 'unitPrice'],
          expr: { $multiply: ['$quantity', '$unitPrice'] },
        },
      });

      // Define constraint
      await logic.defineConstraint({
        name: 'positive_qty',
        on: 'items',
        expr: { $gt: ['$quantity', 0] },
        message: 'Quantity must be positive',
      });

      // Validate before inserting
      logic.validateRecord(
        'items',
        { id: 'i1', quantity: 3, unitPrice: 100 },
        'insert',
      );

      // Insert and check computed
      await store.bucket('items').insert({
        id: 'i1',
        quantity: 3,
        unitPrice: 100,
      });
      await logic.settle();

      const record = await store.bucket('items').get('i1');
      expect(record?.total).toBe(300);

      // Constraint violation
      expect(() =>
        logic.validateRecord(
          'items',
          { id: 'i2', quantity: 0, unitPrice: 50 },
          'insert',
        ),
      ).toThrow(ConstraintViolationError);
    });

    it('view + computed + mutation flow', async () => {
      await defineItemsBucket();
      await defineCustomersBucket();

      // Define computed field on items
      await logic.defineComputed('items', {
        total: {
          depends: ['quantity', 'unitPrice'],
          expr: { $multiply: ['$quantity', '$unitPrice'] },
        },
      });

      // Insert data
      await store.bucket('customers').insert({ id: 'c1', name: 'Alice' });
      await store.bucket('items').insert({
        id: 'i1',
        quantity: 2,
        unitPrice: 50,
      });
      await logic.settle();

      // Define view
      await logic.defineView({
        name: 'item_list',
        from: { i: 'items' },
        select: {
          id: 'i.id',
          total: 'i.total',
        },
      });

      const results = logic.queryView('item_list');
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ id: 'i1', total: 100 });
    });
  });

  // ── Destroy ──────────────────────────────────────────────────────

  describe('destroy', () => {
    it('cleans up all managers', async () => {
      await defineItemsBucket();

      await logic.defineComputed('items', {
        total: {
          depends: ['quantity', 'unitPrice'],
          expr: { $multiply: ['$quantity', '$unitPrice'] },
        },
      });

      await logic.defineConstraint({
        name: 'c1',
        on: 'items',
        expr: { $gt: ['$quantity', 0] },
        message: 'msg',
      });

      await logic.defineView({
        name: 'v1',
        from: { i: 'items' },
        select: { id: 'i.id' },
      });

      await logic.destroy();

      expect(logic.listComputed()).toEqual([]);
      expect(logic.listViews()).toEqual([]);
      expect(logic.listConstraints()).toEqual([]);
    });

    it('can be called multiple times safely', async () => {
      await logic.destroy();
      await logic.destroy();
    });
  });
});

// ── Persistence ────────────────────────────────────────────────────

describe('Logic persistence', () => {
  let store: Store;
  let adapter: MemoryAdapter;

  beforeEach(async () => {
    store = await Store.start();
    adapter = new MemoryAdapter();
  });

  afterEach(async () => {
    await store.stop();
  });

  async function defineItemsBucket(): Promise<void> {
    await store.defineBucket('items', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        quantity: { type: 'number' },
        unitPrice: { type: 'number' },
      },
    });
  }

  async function defineInvoicesBucket(): Promise<void> {
    await store.defineBucket('invoices', {
      key: 'id',
      schema: {
        id: { type: 'string', required: true },
        total: { type: 'number' },
      },
    });
  }

  it('persists computed field definitions', async () => {
    await defineItemsBucket();
    const logic = await Logic.start({ store, persistence: adapter });

    await logic.defineComputed('items', {
      total: {
        depends: ['quantity', 'unitPrice'],
        expr: { $multiply: ['$quantity', '$unitPrice'] },
      },
    });
    await logic.destroy();

    // Verify adapter has the data
    const keys = await adapter.listKeys('logic:computed:');
    expect(keys).toHaveLength(1);
    expect(keys[0]).toBe('logic:computed:items');
  });

  it('restores computed fields on restart', async () => {
    await defineItemsBucket();

    // First instance — define computed
    const logic1 = await Logic.start({ store, persistence: adapter });
    await logic1.defineComputed('items', {
      total: {
        depends: ['quantity', 'unitPrice'],
        expr: { $multiply: ['$quantity', '$unitPrice'] },
      },
    });
    await logic1.destroy();

    // Second instance — should restore from persistence
    const logic2 = await Logic.start({ store, persistence: adapter });
    expect(logic2.listComputed()).toHaveLength(1);
    expect(logic2.getComputed('items')).toBeDefined();

    // Verify it still works — insert and check computed
    await store.bucket('items').insert({ id: 'i1', quantity: 4, unitPrice: 25 });
    await logic2.settle();

    const record = await store.bucket('items').get('i1');
    expect(record?.total).toBe(100);

    await logic2.destroy();
  });

  it('persists and restores constraint definitions', async () => {
    const logic1 = await Logic.start({ store, persistence: adapter });
    await logic1.defineConstraint({
      name: 'positive_total',
      on: 'invoices',
      expr: { $gt: ['$total', 0] },
      message: 'Total must be positive',
    });
    await logic1.destroy();

    // Verify adapter has the data
    const keys = await adapter.listKeys('logic:constraint:');
    expect(keys).toHaveLength(1);

    // Restore
    const logic2 = await Logic.start({ store, persistence: adapter });
    expect(logic2.listConstraints()).toHaveLength(1);
    expect(logic2.getConstraint('positive_total')).toBeDefined();

    // Constraint should be active
    expect(() =>
      logic2.validateRecord('invoices', { id: '1', total: -5 }, 'insert'),
    ).toThrow(ConstraintViolationError);

    await logic2.destroy();
  });

  it('persists and restores view definitions', async () => {
    await defineInvoicesBucket();
    await store.bucket('invoices').insert({ id: 'inv1', total: 100 });

    const logic1 = await Logic.start({ store, persistence: adapter });
    await logic1.defineView({
      name: 'inv_list',
      from: { i: 'invoices' },
      select: { id: 'i.id', total: 'i.total' },
    });
    await logic1.destroy();

    // Verify adapter has the data
    const keys = await adapter.listKeys('logic:view:');
    expect(keys).toHaveLength(1);

    // Restore
    const logic2 = await Logic.start({ store, persistence: adapter });
    expect(logic2.listViews()).toHaveLength(1);

    // View should be materialized with current data
    const results = logic2.queryView('inv_list');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: 'inv1', total: 100 });

    await logic2.destroy();
  });

  it('removes persisted computed on drop', async () => {
    await defineItemsBucket();
    const logic = await Logic.start({ store, persistence: adapter });

    await logic.defineComputed('items', {
      total: {
        depends: ['quantity', 'unitPrice'],
        expr: { $multiply: ['$quantity', '$unitPrice'] },
      },
    });

    expect(await adapter.listKeys('logic:computed:')).toHaveLength(1);

    await logic.dropComputed('items');

    expect(await adapter.listKeys('logic:computed:')).toHaveLength(0);

    await logic.destroy();
  });

  it('removes persisted constraint on drop', async () => {
    const logic = await Logic.start({ store, persistence: adapter });

    await logic.defineConstraint({
      name: 'c1',
      on: 'invoices',
      expr: { $gt: ['$total', 0] },
      message: 'msg',
    });

    expect(await adapter.listKeys('logic:constraint:')).toHaveLength(1);

    await logic.dropConstraint('c1');

    expect(await adapter.listKeys('logic:constraint:')).toHaveLength(0);

    await logic.destroy();
  });

  it('removes persisted view on drop', async () => {
    await defineInvoicesBucket();
    const logic = await Logic.start({ store, persistence: adapter });

    await logic.defineView({
      name: 'v1',
      from: { i: 'invoices' },
      select: { id: 'i.id' },
    });

    expect(await adapter.listKeys('logic:view:')).toHaveLength(1);

    await logic.dropView('v1');

    expect(await adapter.listKeys('logic:view:')).toHaveLength(0);

    await logic.destroy();
  });

  it('restores all types of definitions together', async () => {
    await defineItemsBucket();
    await defineInvoicesBucket();

    const logic1 = await Logic.start({ store, persistence: adapter });

    await logic1.defineComputed('items', {
      total: {
        depends: ['quantity', 'unitPrice'],
        expr: { $multiply: ['$quantity', '$unitPrice'] },
      },
    });
    await logic1.defineConstraint({
      name: 'positive_total',
      on: 'invoices',
      expr: { $gt: ['$total', 0] },
      message: 'Must be positive',
    });
    await logic1.defineView({
      name: 'inv_list',
      from: { i: 'invoices' },
      select: { id: 'i.id', total: 'i.total' },
    });

    await logic1.destroy();

    // Restore everything
    const logic2 = await Logic.start({ store, persistence: adapter });

    expect(logic2.listComputed()).toHaveLength(1);
    expect(logic2.listConstraints()).toHaveLength(1);
    expect(logic2.listViews()).toHaveLength(1);

    // All should be functional
    expect(logic2.getComputed('items')).toBeDefined();
    expect(logic2.getConstraint('positive_total')).toBeDefined();
    expect(logic2.queryView('inv_list')).toBeDefined();

    await logic2.destroy();
  });

  it('handles empty persistence gracefully', async () => {
    // Start with empty adapter — no definitions to restore
    const logic = await Logic.start({ store, persistence: adapter });
    expect(logic.listComputed()).toEqual([]);
    expect(logic.listViews()).toEqual([]);
    expect(logic.listConstraints()).toEqual([]);
    await logic.destroy();
  });
});
