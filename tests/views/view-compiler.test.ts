import { describe, it, expect, beforeEach } from 'vitest';
import {
  compileView,
  ViewCompilationError,
} from '../../src/views/view-compiler.js';
import { createEvaluator } from '../../src/index.js';
import type { ExpressionEvaluator } from '../../src/expr/index.js';
import type { DerivedViewDefinition } from '../../src/views/types.js';

let evaluator: ExpressionEvaluator;

beforeEach(() => {
  evaluator = createEvaluator();
});

// ── Compilation errors ────────────────────────────────────────────────────

describe('compileView — validation', () => {
  it('throws on empty "from"', () => {
    expect(() =>
      compileView({ name: 'v', from: {}, select: {} } as DerivedViewDefinition),
    ).toThrow(ViewCompilationError);
  });

  it('throws on invalid aliased field in join', () => {
    expect(() =>
      compileView({
        name: 'v',
        from: { a: 'bucket1' },
        join: { 'nofield': 'a.id' },
        select: {},
      } as DerivedViewDefinition),
    ).toThrow(ViewCompilationError);
  });
});

// ── Simple select (no join) ───────────────────────────────────────────────

describe('compileView — simple select', () => {
  it('selects fields from a single source', () => {
    const fn = compileView({
      name: 'users_view',
      from: { u: 'users' },
      select: {
        name: 'u.name',
        email: 'u.email',
      },
    });

    const result = fn(
      {
        u: [
          { id: '1', name: 'Alice', email: 'alice@test.com' },
          { id: '2', name: 'Bob', email: 'bob@test.com' },
        ],
      },
      evaluator,
    );

    expect(result).toEqual([
      { name: 'Alice', email: 'alice@test.com' },
      { name: 'Bob', email: 'bob@test.com' },
    ]);
  });

  it('returns empty array when source is empty', () => {
    const fn = compileView({
      name: 'v',
      from: { u: 'users' },
      select: { name: 'u.name' },
    });

    expect(fn({ u: [] }, evaluator)).toEqual([]);
  });

  it('evaluates expressions in select', () => {
    const fn = compileView({
      name: 'v',
      from: { i: 'items' },
      select: {
        total: { $multiply: ['$i.qty', '$i.price'] },
      },
    });

    const result = fn(
      { i: [{ qty: 5, price: 100 }, { qty: 2, price: 50 }] },
      evaluator,
    );

    expect(result).toEqual([{ total: 500 }, { total: 100 }]);
  });

  it('handles $field reference in select', () => {
    const fn = compileView({
      name: 'v',
      from: { i: 'items' },
      select: {
        price: '$i.price',
      },
    });

    const result = fn({ i: [{ price: 42 }] }, evaluator);
    expect(result).toEqual([{ price: 42 }]);
  });
});

// ── Inner join ────────────────────────────────────────────────────────────

describe('compileView — inner join', () => {
  const invoices = [
    { id: 'inv1', customerId: 'c1', total: 1000 },
    { id: 'inv2', customerId: 'c2', total: 2000 },
    { id: 'inv3', customerId: 'c1', total: 500 },
  ];

  const customers = [
    { id: 'c1', name: 'Alice' },
    { id: 'c2', name: 'Bob' },
  ];

  it('joins two sources by matching fields', () => {
    const fn = compileView({
      name: 'invoice_details',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      select: {
        invoiceId: 'i.id',
        customerName: 'c.name',
        total: 'i.total',
      },
    });

    const result = fn({ i: invoices, c: customers }, evaluator);

    expect(result).toEqual([
      { invoiceId: 'inv1', customerName: 'Alice', total: 1000 },
      { invoiceId: 'inv2', customerName: 'Bob', total: 2000 },
      { invoiceId: 'inv3', customerName: 'Alice', total: 500 },
    ]);
  });

  it('produces no results when join has no matches', () => {
    const fn = compileView({
      name: 'v',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      select: { id: 'i.id' },
    });

    const result = fn(
      {
        i: [{ id: '1', customerId: 'nonexistent' }],
        c: customers,
      },
      evaluator,
    );

    expect(result).toEqual([]);
  });

  it('handles join condition on either side', () => {
    // Join condition with the new alias on the left side
    const fn = compileView({
      name: 'v',
      from: { c: 'customers', i: 'invoices' },
      join: { 'i.customerId': 'c.id' },
      select: {
        customerName: 'c.name',
        total: 'i.total',
      },
    });

    const result = fn({ c: customers, i: invoices }, evaluator);
    expect(result).toHaveLength(3);
  });
});

// ── Cross join ────────────────────────────────────────────────────────────

describe('compileView — cross join', () => {
  it('produces cartesian product when no join conditions', () => {
    const fn = compileView({
      name: 'v',
      from: { a: 'as', b: 'bs' },
      select: { x: 'a.x', y: 'b.y' },
    });

    const result = fn(
      { a: [{ x: 1 }, { x: 2 }], b: [{ y: 'a' }, { y: 'b' }] },
      evaluator,
    );

    expect(result).toEqual([
      { x: 1, y: 'a' },
      { x: 1, y: 'b' },
      { x: 2, y: 'a' },
      { x: 2, y: 'b' },
    ]);
  });
});

// ── Filter (where) ───────────────────────────────────────────────────────

describe('compileView — where filter', () => {
  const records = [
    { id: '1', status: 'paid', amount: 100 },
    { id: '2', status: 'pending', amount: 200 },
    { id: '3', status: 'paid', amount: 300 },
    { id: '4', status: 'cancelled', amount: 50 },
  ];

  it('filters by equality', () => {
    const fn = compileView({
      name: 'v',
      from: { r: 'records' },
      where: { 'r.status': 'paid' },
      select: { id: 'r.id' },
    });

    const result = fn({ r: records }, evaluator);
    expect(result).toEqual([{ id: '1' }, { id: '3' }]);
  });

  it('filters with $gt operator', () => {
    const fn = compileView({
      name: 'v',
      from: { r: 'records' },
      where: { 'r.amount': { $gt: 100 } },
      select: { id: 'r.id', amount: 'r.amount' },
    });

    const result = fn({ r: records }, evaluator);
    expect(result).toEqual([
      { id: '2', amount: 200 },
      { id: '3', amount: 300 },
    ]);
  });

  it('filters with $in operator', () => {
    const fn = compileView({
      name: 'v',
      from: { r: 'records' },
      where: { 'r.status': { $in: ['paid', 'pending'] } },
      select: { id: 'r.id' },
    });

    const result = fn({ r: records }, evaluator);
    expect(result).toEqual([{ id: '1' }, { id: '2' }, { id: '3' }]);
  });

  it('filters with $or', () => {
    const fn = compileView({
      name: 'v',
      from: { r: 'records' },
      where: {
        $or: [
          { 'r.status': 'cancelled' },
          { 'r.amount': { $gte: 300 } },
        ],
      },
      select: { id: 'r.id' },
    });

    const result = fn({ r: records }, evaluator);
    expect(result).toEqual([{ id: '3' }, { id: '4' }]);
  });

  it('filters with $and (multiple conditions)', () => {
    const fn = compileView({
      name: 'v',
      from: { r: 'records' },
      where: {
        'r.status': 'paid',
        'r.amount': { $gte: 200 },
      },
      select: { id: 'r.id' },
    });

    const result = fn({ r: records }, evaluator);
    expect(result).toEqual([{ id: '3' }]);
  });

  it('filters joined data', () => {
    const fn = compileView({
      name: 'v',
      from: { i: 'invoices', c: 'customers' },
      join: { 'i.customerId': 'c.id' },
      where: { 'c.name': 'Alice' },
      select: { total: 'i.total' },
    });

    const result = fn(
      {
        i: [
          { id: '1', customerId: 'c1', total: 100 },
          { id: '2', customerId: 'c2', total: 200 },
        ],
        c: [
          { id: 'c1', name: 'Alice' },
          { id: 'c2', name: 'Bob' },
        ],
      },
      evaluator,
    );

    expect(result).toEqual([{ total: 100 }]);
  });

  it('filters with $between', () => {
    const fn = compileView({
      name: 'v',
      from: { r: 'records' },
      where: { 'r.amount': { $between: [100, 200] } },
      select: { id: 'r.id' },
    });

    const result = fn({ r: records }, evaluator);
    expect(result).toEqual([{ id: '1' }, { id: '2' }]);
  });

  it('filters with $exists', () => {
    const fn = compileView({
      name: 'v',
      from: { r: 'records' },
      where: { 'r.notes': { $exists: false } },
      select: { id: 'r.id' },
    });

    const result = fn(
      {
        r: [
          { id: '1', notes: 'hello' },
          { id: '2' },
        ],
      },
      evaluator,
    );

    expect(result).toEqual([{ id: '2' }]);
  });

  it('filters with $neq', () => {
    const fn = compileView({
      name: 'v',
      from: { r: 'records' },
      where: { 'r.status': { $neq: 'cancelled' } },
      select: { id: 'r.id' },
    });

    const result = fn({ r: records }, evaluator);
    expect(result).toEqual([{ id: '1' }, { id: '2' }, { id: '3' }]);
  });
});

// ── GroupBy + Aggregation ─────────────────────────────────────────────────

describe('compileView — groupBy + aggregation', () => {
  const journalEntries = [
    { id: '1', accountId: 'a1', debit: 100, credit: 0 },
    { id: '2', accountId: 'a1', debit: 200, credit: 0 },
    { id: '3', accountId: 'a2', debit: 0, credit: 150 },
    { id: '4', accountId: 'a1', debit: 0, credit: 50 },
    { id: '5', accountId: 'a2', debit: 0, credit: 100 },
  ];

  it('groups and sums', () => {
    const fn = compileView({
      name: 'balances',
      from: { je: 'journal_entries' },
      groupBy: 'je.accountId',
      select: {
        accountId: 'je.accountId',
        totalDebit: { $sum: 'je.debit' },
        totalCredit: { $sum: 'je.credit' },
      },
    });

    const result = fn({ je: journalEntries }, evaluator);

    expect(result).toEqual([
      { accountId: 'a1', totalDebit: 300, totalCredit: 50 },
      { accountId: 'a2', totalDebit: 0, totalCredit: 250 },
    ]);
  });

  it('groups and computes average', () => {
    const fn = compileView({
      name: 'avg_view',
      from: { je: 'journal_entries' },
      groupBy: 'je.accountId',
      select: {
        accountId: 'je.accountId',
        avgDebit: { $avg: 'je.debit' },
      },
    });

    const result = fn({ je: journalEntries }, evaluator);

    expect(result).toEqual([
      { accountId: 'a1', avgDebit: 100 },
      { accountId: 'a2', avgDebit: 0 },
    ]);
  });

  it('groups and counts', () => {
    const fn = compileView({
      name: 'count_view',
      from: { je: 'journal_entries' },
      groupBy: 'je.accountId',
      select: {
        accountId: 'je.accountId',
        count: { $count: '*' },
      },
    });

    const result = fn({ je: journalEntries }, evaluator);

    expect(result).toEqual([
      { accountId: 'a1', count: 3 },
      { accountId: 'a2', count: 2 },
    ]);
  });

  it('groups and computes min/max', () => {
    const fn = compileView({
      name: 'minmax_view',
      from: { je: 'journal_entries' },
      groupBy: 'je.accountId',
      select: {
        accountId: 'je.accountId',
        minDebit: { $min: 'je.debit' },
        maxDebit: { $max: 'je.debit' },
      },
    });

    const result = fn({ je: journalEntries }, evaluator);

    expect(result).toEqual([
      { accountId: 'a1', minDebit: 0, maxDebit: 200 },
      { accountId: 'a2', minDebit: 0, maxDebit: 0 },
    ]);
  });

  it('groups with expression combining aggregates', () => {
    const fn = compileView({
      name: 'balance_view',
      from: { je: 'journal_entries' },
      groupBy: 'je.accountId',
      select: {
        accountId: 'je.accountId',
        balance: {
          $subtract: [{ $sum: 'je.debit' }, { $sum: 'je.credit' }],
        },
      },
    });

    const result = fn({ je: journalEntries }, evaluator);

    expect(result).toEqual([
      { accountId: 'a1', balance: 250 },
      { accountId: 'a2', balance: -250 },
    ]);
  });

  it('groups across joined sources', () => {
    const accounts = [
      { id: 'a1', name: 'Cash' },
      { id: 'a2', name: 'Revenue' },
    ];

    const fn = compileView({
      name: 'named_balances',
      from: { je: 'journal_entries', a: 'accounts' },
      join: { 'je.accountId': 'a.id' },
      groupBy: 'je.accountId',
      select: {
        accountName: 'a.name',
        totalDebit: { $sum: 'je.debit' },
        totalCredit: { $sum: 'je.credit' },
      },
    });

    const result = fn({ je: journalEntries, a: accounts }, evaluator);

    expect(result).toEqual([
      { accountName: 'Cash', totalDebit: 300, totalCredit: 50 },
      { accountName: 'Revenue', totalDebit: 0, totalCredit: 250 },
    ]);
  });

  it('groups by multiple fields', () => {
    const sales = [
      { region: 'EU', category: 'A', amount: 100 },
      { region: 'EU', category: 'B', amount: 200 },
      { region: 'US', category: 'A', amount: 150 },
      { region: 'EU', category: 'A', amount: 50 },
    ];

    const fn = compileView({
      name: 'v',
      from: { s: 'sales' },
      groupBy: ['s.region', 's.category'],
      select: {
        region: 's.region',
        category: 's.category',
        total: { $sum: 's.amount' },
      },
    });

    const result = fn({ s: sales }, evaluator);

    expect(result).toEqual([
      { region: 'EU', category: 'A', total: 150 },
      { region: 'EU', category: 'B', total: 200 },
      { region: 'US', category: 'A', total: 150 },
    ]);
  });
});

// ── OrderBy ───────────────────────────────────────────────────────────────

describe('compileView — orderBy', () => {
  it('sorts ascending by default', () => {
    const fn = compileView({
      name: 'v',
      from: { u: 'users' },
      select: { name: 'u.name', age: 'u.age' },
      orderBy: [{ field: 'age' }],
    });

    const result = fn(
      {
        u: [
          { name: 'Charlie', age: 30 },
          { name: 'Alice', age: 25 },
          { name: 'Bob', age: 28 },
        ],
      },
      evaluator,
    );

    expect(result.map((r) => r['name'])).toEqual(['Alice', 'Bob', 'Charlie']);
  });

  it('sorts descending', () => {
    const fn = compileView({
      name: 'v',
      from: { u: 'users' },
      select: { name: 'u.name', age: 'u.age' },
      orderBy: [{ field: 'age', direction: 'desc' }],
    });

    const result = fn(
      {
        u: [
          { name: 'Alice', age: 25 },
          { name: 'Charlie', age: 30 },
          { name: 'Bob', age: 28 },
        ],
      },
      evaluator,
    );

    expect(result.map((r) => r['name'])).toEqual(['Charlie', 'Bob', 'Alice']);
  });

  it('sorts by multiple fields', () => {
    const fn = compileView({
      name: 'v',
      from: { u: 'users' },
      select: { name: 'u.name', age: 'u.age', city: 'u.city' },
      orderBy: [
        { field: 'city', direction: 'asc' },
        { field: 'age', direction: 'desc' },
      ],
    });

    const result = fn(
      {
        u: [
          { name: 'Alice', age: 25, city: 'Prague' },
          { name: 'Bob', age: 30, city: 'Brno' },
          { name: 'Charlie', age: 28, city: 'Prague' },
        ],
      },
      evaluator,
    );

    expect(result.map((r) => r['name'])).toEqual(['Bob', 'Charlie', 'Alice']);
  });

  it('handles null values in sort', () => {
    const fn = compileView({
      name: 'v',
      from: { u: 'users' },
      select: { name: 'u.name', age: 'u.age' },
      orderBy: [{ field: 'age' }],
    });

    const result = fn(
      {
        u: [
          { name: 'Bob', age: 30 },
          { name: 'Alice' },
          { name: 'Charlie', age: 25 },
        ],
      },
      evaluator,
    );

    expect(result.map((r) => r['name'])).toEqual(['Alice', 'Charlie', 'Bob']);
  });
});

// ── Limit ─────────────────────────────────────────────────────────────────

describe('compileView — limit', () => {
  it('limits the number of results', () => {
    const fn = compileView({
      name: 'v',
      from: { u: 'users' },
      select: { name: 'u.name' },
      limit: 2,
    });

    const result = fn(
      {
        u: [
          { name: 'Alice' },
          { name: 'Bob' },
          { name: 'Charlie' },
        ],
      },
      evaluator,
    );

    expect(result).toEqual([{ name: 'Alice' }, { name: 'Bob' }]);
  });

  it('returns all results when limit exceeds count', () => {
    const fn = compileView({
      name: 'v',
      from: { u: 'users' },
      select: { name: 'u.name' },
      limit: 100,
    });

    const result = fn({ u: [{ name: 'Alice' }] }, evaluator);
    expect(result).toEqual([{ name: 'Alice' }]);
  });

  it('combines orderBy and limit (top-N)', () => {
    const fn = compileView({
      name: 'top_earners',
      from: { u: 'users' },
      select: { name: 'u.name', salary: 'u.salary' },
      orderBy: [{ field: 'salary', direction: 'desc' }],
      limit: 2,
    });

    const result = fn(
      {
        u: [
          { name: 'Alice', salary: 50000 },
          { name: 'Bob', salary: 80000 },
          { name: 'Charlie', salary: 60000 },
        ],
      },
      evaluator,
    );

    expect(result).toEqual([
      { name: 'Bob', salary: 80000 },
      { name: 'Charlie', salary: 60000 },
    ]);
  });
});

// ── Complex expressions in select ─────────────────────────────────────────

describe('compileView — complex expressions', () => {
  it('uses nested expressions', () => {
    const fn = compileView({
      name: 'v',
      from: { i: 'items' },
      select: {
        total: {
          $multiply: [
            '$i.quantity',
            {
              $subtract: [
                '$i.unitPrice',
                { $multiply: ['$i.unitPrice', '$i.discount'] },
              ],
            },
          ],
        },
      },
    });

    const result = fn(
      { i: [{ quantity: 10, unitPrice: 100, discount: 0.1 }] },
      evaluator,
    );

    expect(result[0]!['total']).toBe(900);
  });

  it('uses $cond in select', () => {
    const fn = compileView({
      name: 'v',
      from: { o: 'orders' },
      select: {
        label: {
          $cond: [
            { $gt: ['$o.total', 1000] },
            'premium',
            'standard',
          ],
        },
      },
    });

    const result = fn(
      { o: [{ total: 500 }, { total: 2000 }] },
      evaluator,
    );

    expect(result).toEqual([{ label: 'standard' }, { label: 'premium' }]);
  });

  it('uses $concat in select', () => {
    const fn = compileView({
      name: 'v',
      from: { u: 'users' },
      select: {
        fullName: { $concat: ['$u.firstName', ' ', '$u.lastName'] },
      },
    });

    const result = fn(
      { u: [{ firstName: 'John', lastName: 'Doe' }] },
      evaluator,
    );

    expect(result).toEqual([{ fullName: 'John Doe' }]);
  });
});

// ── Missing source data ──────────────────────────────────────────────────

describe('compileView — edge cases', () => {
  it('handles missing source alias gracefully', () => {
    const fn = compileView({
      name: 'v',
      from: { u: 'users' },
      select: { name: 'u.name' },
    });

    // Source not provided at all
    const result = fn({}, evaluator);
    expect(result).toEqual([]);
  });

  it('handles undefined field references', () => {
    const fn = compileView({
      name: 'v',
      from: { u: 'users' },
      select: { missing: 'u.nonexistent' },
    });

    const result = fn({ u: [{ name: 'Alice' }] }, evaluator);
    expect(result).toEqual([{ missing: undefined }]);
  });
});
