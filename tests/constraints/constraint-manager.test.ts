import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Store } from '@hamicek/noex-store';
import {
  createEvaluator,
  ConstraintManager,
  ConstraintViolationError,
} from '../../src/index.js';
import type { ExpressionEvaluator } from '../../src/expr/index.js';
import type { Expression } from '../../src/expr/types.js';

let store: Store;
let evaluator: ExpressionEvaluator;
let manager: ConstraintManager;

async function defineAccountsBucket(): Promise<void> {
  await store.defineBucket('accounts', {
    key: 'id',
    schema: {
      id: { type: 'string', required: true },
      name: { type: 'string', required: true },
      balance: { type: 'number', required: true },
    },
  });
}

async function defineInvoicesBucket(): Promise<void> {
  await store.defineBucket('invoices', {
    key: 'id',
    schema: {
      id: { type: 'string', required: true },
      issueDate: { type: 'string', required: true },
      dueDate: { type: 'string', required: true },
      total: { type: 'number', required: true },
      status: { type: 'string' },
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

beforeEach(async () => {
  store = await Store.start();
  evaluator = createEvaluator();
  manager = new ConstraintManager(store, evaluator);
});

afterEach(async () => {
  manager.destroy();
  await store.stop();
});

// ── Record-scope constraints ─────────────────────────────────────────

describe('record-scope constraints', () => {
  it('passes when constraint expression evaluates to true', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
    });

    expect(() =>
      manager.validate('accounts', { id: '1', name: 'Alice', balance: 100 }, 'insert'),
    ).not.toThrow();
  });

  it('throws ConstraintViolationError when constraint is violated', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
    });

    expect(() =>
      manager.validate('accounts', { id: '1', name: 'Bob', balance: -50 }, 'insert'),
    ).toThrow(ConstraintViolationError);
  });

  it('includes constraint name and message in the error', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
    });

    try {
      manager.validate('accounts', { id: '1', name: 'X', balance: -1 }, 'insert');
      expect.unreachable('Should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ConstraintViolationError);
      const violation = err as ConstraintViolationError;
      expect(violation.constraintName).toBe('positive_balance');
      expect(violation.message).toBe('Balance must not be negative');
    }
  });

  it('validates zero boundary correctly', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
    });

    // Exactly zero is valid
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'Zero', balance: 0 }, 'insert'),
    ).not.toThrow();
  });
});

// ── Cross-field constraints ──────────────────────────────────────────

describe('cross-field constraints', () => {
  // Note: comparison operators ($gte, $gt, etc.) cast to Number, so date
  // string comparison uses $daysBetween which properly parses dates.
  it('validates cross-field date relationship (dueDate >= issueDate)', () => {
    manager.define({
      name: 'due_after_issue',
      on: 'invoices',
      expr: { $gte: [{ $daysBetween: ['$issueDate', '$dueDate'] }, 0] },
      message: 'Due date must be on or after issue date',
    });

    // Valid: dueDate after issueDate
    expect(() =>
      manager.validate(
        'invoices',
        { id: '1', issueDate: '2025-01-01', dueDate: '2025-02-01', total: 100 },
        'insert',
      ),
    ).not.toThrow();

    // Invalid: dueDate before issueDate
    expect(() =>
      manager.validate(
        'invoices',
        { id: '2', issueDate: '2025-03-01', dueDate: '2025-01-01', total: 200 },
        'insert',
      ),
    ).toThrow(ConstraintViolationError);
  });

  it('validates same-date edge case', () => {
    manager.define({
      name: 'due_after_issue',
      on: 'invoices',
      expr: { $gte: [{ $daysBetween: ['$issueDate', '$dueDate'] }, 0] },
      message: 'Due date must be on or after issue date',
    });

    // Same date is valid (daysBetween = 0, gte 0 → true)
    expect(() =>
      manager.validate(
        'invoices',
        { id: '1', issueDate: '2025-01-15', dueDate: '2025-01-15', total: 50 },
        'insert',
      ),
    ).not.toThrow();
  });

  it('validates numeric cross-field constraint', () => {
    manager.define({
      name: 'debit_or_credit',
      on: 'transactions',
      // At least one of debit/credit must be positive
      expr: { $gt: [{ $add: ['$debit', '$credit'] }, 0] },
      message: 'At least one of debit or credit must be positive',
    });

    expect(() =>
      manager.validate('transactions', { id: '1', txRef: 'TX', debit: 100, credit: 0 }, 'insert'),
    ).not.toThrow();

    expect(() =>
      manager.validate('transactions', { id: '2', txRef: 'TX', debit: 0, credit: 0 }, 'insert'),
    ).toThrow(ConstraintViolationError);
  });
});

// ── Operation filtering ──────────────────────────────────────────────

describe('operation filtering', () => {
  it('applies constraint only on specified operations', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
      operations: ['insert'],
    });

    // Insert: constraint applies
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: -1 }, 'insert'),
    ).toThrow(ConstraintViolationError);

    // Update: constraint does NOT apply
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: -1 }, 'update'),
    ).not.toThrow();
  });

  it('defaults to insert and update operations', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
    });

    // Both insert and update should enforce
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: -1 }, 'insert'),
    ).toThrow(ConstraintViolationError);
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: -1 }, 'update'),
    ).toThrow(ConstraintViolationError);

    // Delete should not enforce
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: -1 }, 'delete'),
    ).not.toThrow();
  });

  it('supports delete operation constraint', () => {
    manager.define({
      name: 'no_delete_positive',
      on: 'accounts',
      expr: { $lte: ['$balance', 0] },
      message: 'Cannot delete account with positive balance',
      operations: ['delete'],
    });

    // Delete positive balance: violates
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: 100 }, 'delete'),
    ).toThrow(ConstraintViolationError);

    // Delete zero balance: passes
    expect(() =>
      manager.validate('accounts', { id: '2', name: 'Y', balance: 0 }, 'delete'),
    ).not.toThrow();
  });
});

// ── Multiple constraints on one bucket ───────────────────────────────

describe('multiple constraints', () => {
  it('validates all constraints on a bucket', () => {
    manager.define({
      name: 'positive_total',
      on: 'invoices',
      expr: { $gt: ['$total', 0] },
      message: 'Total must be positive',
    });
    manager.define({
      name: 'due_after_issue',
      on: 'invoices',
      expr: { $gte: [{ $daysBetween: ['$issueDate', '$dueDate'] }, 0] },
      message: 'Due date must be on or after issue date',
    });

    // Violates first constraint (total = 0)
    expect(() =>
      manager.validate(
        'invoices',
        { id: '1', issueDate: '2025-01-01', dueDate: '2025-02-01', total: 0 },
        'insert',
      ),
    ).toThrow(ConstraintViolationError);
  });

  it('passes when all constraints are satisfied', () => {
    manager.define({
      name: 'positive_total',
      on: 'invoices',
      expr: { $gt: ['$total', 0] },
      message: 'Total must be positive',
    });
    manager.define({
      name: 'due_after_issue',
      on: 'invoices',
      expr: { $gte: [{ $daysBetween: ['$issueDate', '$dueDate'] }, 0] },
      message: 'Due date must be on or after issue date',
    });

    expect(() =>
      manager.validate(
        'invoices',
        { id: '1', issueDate: '2025-01-01', dueDate: '2025-02-01', total: 100 },
        'insert',
      ),
    ).not.toThrow();
  });

  it('identifies which constraint was violated', () => {
    manager.define({
      name: 'positive_total',
      on: 'invoices',
      expr: { $gt: ['$total', 0] },
      message: 'Total must be positive',
    });
    manager.define({
      name: 'due_after_issue',
      on: 'invoices',
      expr: { $gte: [{ $daysBetween: ['$issueDate', '$dueDate'] }, 0] },
      message: 'Due date must be on or after issue date',
    });

    try {
      manager.validate(
        'invoices',
        { id: '1', issueDate: '2025-01-01', dueDate: '2025-02-01', total: -5 },
        'insert',
      );
      expect.unreachable('Should have thrown');
    } catch (err) {
      const violation = err as ConstraintViolationError;
      expect(violation.constraintName).toBe('positive_total');
    }
  });
});

// ── No constraints for bucket ────────────────────────────────────────

describe('no constraints', () => {
  it('passes validation when no constraints are defined for the bucket', () => {
    expect(() =>
      manager.validate('unknown_bucket', { id: '1' }, 'insert'),
    ).not.toThrow();
  });

  it('does not affect other buckets', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
    });

    // Validating a different bucket should pass
    expect(() =>
      manager.validate('invoices', { id: '1', balance: -999 }, 'insert'),
    ).not.toThrow();
  });
});

// ── Group-scope constraints ──────────────────────────────────────────

describe('group-scope constraints', () => {
  it('validates group constraint on insert (balanced debits/credits)', async () => {
    await defineTransactionsBucket();

    manager.define({
      name: 'balanced_transaction',
      on: 'transactions',
      expr: {
        $eq: [
          { $sum: 'debit' },
          { $sum: 'credit' },
        ],
      },
      message: 'Total debit must equal total credit per transaction',
      scope: 'group',
      groupBy: 'txRef',
    });

    // First entry: debit 100, credit 0 — unbalanced group
    await expect(
      manager.validateGroup(
        'transactions',
        { id: 't1', txRef: 'TX001', debit: 100, credit: 0 },
        'insert',
      ),
    ).rejects.toThrow(ConstraintViolationError);
  });

  it('passes group constraint when group is balanced', async () => {
    await defineTransactionsBucket();

    manager.define({
      name: 'balanced_transaction',
      on: 'transactions',
      expr: {
        $eq: [
          { $sum: 'debit' },
          { $sum: 'credit' },
        ],
      },
      message: 'Total debit must equal total credit per transaction',
      scope: 'group',
      groupBy: 'txRef',
    });

    // Insert the debit side
    await store.bucket('transactions').insert({
      id: 't1',
      txRef: 'TX001',
      debit: 100,
      credit: 0,
    });

    // Credit side balances the group
    await expect(
      manager.validateGroup(
        'transactions',
        { id: 't2', txRef: 'TX001', debit: 0, credit: 100 },
        'insert',
      ),
    ).resolves.not.toThrow();
  });

  it('considers existing records in group validation', async () => {
    await defineTransactionsBucket();

    manager.define({
      name: 'balanced_transaction',
      on: 'transactions',
      expr: {
        $eq: [
          { $sum: 'debit' },
          { $sum: 'credit' },
        ],
      },
      message: 'Total debit must equal total credit per transaction',
      scope: 'group',
      groupBy: 'txRef',
    });

    // Insert balanced pair
    await store.bucket('transactions').insert({
      id: 't1',
      txRef: 'TX001',
      debit: 100,
      credit: 0,
    });
    await store.bucket('transactions').insert({
      id: 't2',
      txRef: 'TX001',
      debit: 0,
      credit: 100,
    });

    // Adding another unbalanced entry to the same group
    await expect(
      manager.validateGroup(
        'transactions',
        { id: 't3', txRef: 'TX001', debit: 50, credit: 0 },
        'insert',
      ),
    ).rejects.toThrow(ConstraintViolationError);
  });

  it('isolates groups by groupBy field', async () => {
    await defineTransactionsBucket();

    manager.define({
      name: 'balanced_transaction',
      on: 'transactions',
      expr: {
        $eq: [
          { $sum: 'debit' },
          { $sum: 'credit' },
        ],
      },
      message: 'Total debit must equal total credit per transaction',
      scope: 'group',
      groupBy: 'txRef',
    });

    // TX001 is unbalanced
    await store.bucket('transactions').insert({
      id: 't1',
      txRef: 'TX001',
      debit: 100,
      credit: 0,
    });

    // TX002 is a completely separate group — balanced on its own
    await expect(
      manager.validateGroup(
        'transactions',
        { id: 't2', txRef: 'TX002', debit: 50, credit: 50 },
        'insert',
      ),
    ).resolves.not.toThrow();
  });

  it('handles update within a group', async () => {
    await defineTransactionsBucket();

    manager.define({
      name: 'balanced_transaction',
      on: 'transactions',
      expr: {
        $eq: [
          { $sum: 'debit' },
          { $sum: 'credit' },
        ],
      },
      message: 'Total debit must equal total credit per transaction',
      scope: 'group',
      groupBy: 'txRef',
    });

    // Insert balanced pair
    await store.bucket('transactions').insert({
      id: 't1',
      txRef: 'TX001',
      debit: 100,
      credit: 0,
    });
    await store.bucket('transactions').insert({
      id: 't2',
      txRef: 'TX001',
      debit: 0,
      credit: 100,
    });

    // Update t1 to have different debit — would unbalance the group
    await expect(
      manager.validateGroup(
        'transactions',
        { id: 't1', txRef: 'TX001', debit: 200, credit: 0 },
        'update',
      ),
    ).rejects.toThrow(ConstraintViolationError);

    // Update maintaining balance
    await expect(
      manager.validateGroup(
        'transactions',
        { id: 't1', txRef: 'TX001', debit: 100, credit: 0 },
        'update',
      ),
    ).resolves.not.toThrow();
  });

  it('skips group constraints not matching the operation', async () => {
    await defineTransactionsBucket();

    manager.define({
      name: 'balanced_transaction',
      on: 'transactions',
      expr: {
        $eq: [
          { $sum: 'debit' },
          { $sum: 'credit' },
        ],
      },
      message: 'Total debit must equal total credit per transaction',
      scope: 'group',
      groupBy: 'txRef',
      operations: ['insert'],
    });

    // Insert unbalanced
    await store.bucket('transactions').insert({
      id: 't1',
      txRef: 'TX001',
      debit: 100,
      credit: 0,
    });

    // Update (not in operations list) — should pass
    await expect(
      manager.validateGroup(
        'transactions',
        { id: 't1', txRef: 'TX001', debit: 999, credit: 0 },
        'update',
      ),
    ).resolves.not.toThrow();
  });

  it('handles empty bucket for group validation', async () => {
    await defineTransactionsBucket();

    manager.define({
      name: 'balanced_transaction',
      on: 'transactions',
      expr: {
        $eq: [
          { $sum: 'debit' },
          { $sum: 'credit' },
        ],
      },
      message: 'Total debit must equal total credit per transaction',
      scope: 'group',
      groupBy: 'txRef',
    });

    // Single balanced record in an empty bucket
    await expect(
      manager.validateGroup(
        'transactions',
        { id: 't1', txRef: 'TX001', debit: 50, credit: 50 },
        'insert',
      ),
    ).resolves.not.toThrow();
  });
});

// ── Group constraint requires groupBy ────────────────────────────────

describe('group constraint validation', () => {
  it('throws when defining group constraint without groupBy', () => {
    expect(() =>
      manager.define({
        name: 'bad_group',
        on: 'transactions',
        expr: { $eq: [{ $sum: 'debit' }, { $sum: 'credit' }] },
        message: 'Must balance',
        scope: 'group',
      }),
    ).toThrow('no groupBy field');
  });
});

// ── Drop ─────────────────────────────────────────────────────────────

describe('drop', () => {
  it('stops enforcing constraint after drop', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
    });

    // Constraint is active
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: -1 }, 'insert'),
    ).toThrow(ConstraintViolationError);

    // Drop it
    expect(manager.drop('positive_balance')).toBe(true);

    // No longer enforced
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: -1 }, 'insert'),
    ).not.toThrow();
  });

  it('returns false when dropping non-existent constraint', () => {
    expect(manager.drop('nonexistent')).toBe(false);
  });

  it('allows re-defining after drop', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
    });

    manager.drop('positive_balance');

    // Redefine with a different expression
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gt: ['$balance', 0] },
      message: 'Balance must be strictly positive',
    });

    // Zero balance now fails (gt instead of gte)
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: 0 }, 'insert'),
    ).toThrow(ConstraintViolationError);
  });
});

// ── List and get ─────────────────────────────────────────────────────

describe('list and get', () => {
  it('lists all constraints', () => {
    manager.define({
      name: 'c1',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'msg1',
    });
    manager.define({
      name: 'c2',
      on: 'invoices',
      expr: { $gt: ['$total', 0] },
      message: 'msg2',
    });

    const all = manager.list();
    expect(all).toHaveLength(2);
    expect(all.map((c) => c.name).sort()).toEqual(['c1', 'c2']);
  });

  it('gets a specific constraint by name', () => {
    manager.define({
      name: 'c1',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'msg1',
    });

    const c = manager.get('c1');
    expect(c).toBeDefined();
    expect(c!.name).toBe('c1');
    expect(c!.on).toBe('accounts');
  });

  it('returns undefined for non-existent constraint', () => {
    expect(manager.get('nonexistent')).toBeUndefined();
  });
});

// ── Duplicate definition ─────────────────────────────────────────────

describe('duplicate definition', () => {
  it('throws when defining a constraint with the same name', () => {
    manager.define({
      name: 'c1',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'msg',
    });

    expect(() =>
      manager.define({
        name: 'c1',
        on: 'accounts',
        expr: { $gt: ['$balance', 0] },
        message: 'another msg',
      }),
    ).toThrow('already exists');
  });
});

// ── Expression validation ────────────────────────────────────────────

describe('expression validation', () => {
  it('throws on invalid expression', () => {
    expect(() =>
      manager.define({
        name: 'bad_expr',
        on: 'accounts',
        expr: { $unknown: '$balance' } as Expression,
        message: 'Bad',
      }),
    ).toThrow('Invalid expression');
  });

  it('throws on malformed operator arguments', () => {
    expect(() =>
      manager.define({
        name: 'bad_args',
        on: 'accounts',
        expr: { $add: '$balance' } as Expression,
        message: 'Bad',
      }),
    ).toThrow('Invalid expression');
  });
});

// ── Complex expressions ──────────────────────────────────────────────

describe('complex expressions', () => {
  it('handles conditional constraint with $cond', () => {
    // If status is 'paid', total must be positive
    manager.define({
      name: 'paid_must_have_total',
      on: 'invoices',
      expr: {
        $cond: [
          { $eq: ['$status', 'paid'] },
          { $gt: ['$total', 0] },
          true,
        ],
      },
      message: 'Paid invoices must have a positive total',
    });

    // Paid with positive total: valid
    expect(() =>
      manager.validate(
        'invoices',
        { id: '1', issueDate: '2025-01-01', dueDate: '2025-02-01', total: 100, status: 'paid' },
        'insert',
      ),
    ).not.toThrow();

    // Paid with zero total: invalid
    expect(() =>
      manager.validate(
        'invoices',
        { id: '2', issueDate: '2025-01-01', dueDate: '2025-02-01', total: 0, status: 'paid' },
        'insert',
      ),
    ).toThrow(ConstraintViolationError);

    // Draft with zero total: valid (condition is false, else = true)
    expect(() =>
      manager.validate(
        'invoices',
        { id: '3', issueDate: '2025-01-01', dueDate: '2025-02-01', total: 0, status: 'draft' },
        'insert',
      ),
    ).not.toThrow();
  });

  it('handles $and combination of conditions', () => {
    manager.define({
      name: 'valid_invoice',
      on: 'invoices',
      expr: {
        $and: [
          { $gt: ['$total', 0] },
          { $gte: [{ $daysBetween: ['$issueDate', '$dueDate'] }, 0] },
        ],
      },
      message: 'Invoice must have positive total and valid dates',
    });

    // Both conditions met
    expect(() =>
      manager.validate(
        'invoices',
        { id: '1', issueDate: '2025-01-01', dueDate: '2025-02-01', total: 100 },
        'insert',
      ),
    ).not.toThrow();

    // Negative total
    expect(() =>
      manager.validate(
        'invoices',
        { id: '2', issueDate: '2025-01-01', dueDate: '2025-02-01', total: -5 },
        'insert',
      ),
    ).toThrow(ConstraintViolationError);

    // Due before issue
    expect(() =>
      manager.validate(
        'invoices',
        { id: '3', issueDate: '2025-03-01', dueDate: '2025-01-01', total: 100 },
        'insert',
      ),
    ).toThrow(ConstraintViolationError);
  });

  it('handles $or combination', () => {
    manager.define({
      name: 'valid_account',
      on: 'accounts',
      expr: {
        $or: [
          { $gt: ['$balance', 0] },
          { $eq: ['$name', 'SYSTEM'] },
        ],
      },
      message: 'Account must have positive balance or be SYSTEM',
    });

    // Positive balance
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'Alice', balance: 100 }, 'insert'),
    ).not.toThrow();

    // System account with zero balance
    expect(() =>
      manager.validate('accounts', { id: '2', name: 'SYSTEM', balance: 0 }, 'insert'),
    ).not.toThrow();

    // Neither condition met
    expect(() =>
      manager.validate('accounts', { id: '3', name: 'Bob', balance: 0 }, 'insert'),
    ).toThrow(ConstraintViolationError);
  });

  it('handles $in constraint', () => {
    manager.define({
      name: 'valid_status',
      on: 'invoices',
      expr: { $in: ['$status', ['draft', 'sent', 'paid', 'cancelled']] },
      message: 'Status must be one of: draft, sent, paid, cancelled',
    });

    expect(() =>
      manager.validate(
        'invoices',
        { id: '1', issueDate: '2025-01-01', dueDate: '2025-02-01', total: 100, status: 'paid' },
        'insert',
      ),
    ).not.toThrow();

    expect(() =>
      manager.validate(
        'invoices',
        { id: '2', issueDate: '2025-01-01', dueDate: '2025-02-01', total: 100, status: 'invalid' },
        'insert',
      ),
    ).toThrow(ConstraintViolationError);
  });
});

// ── Destroy ──────────────────────────────────────────────────────────

describe('destroy', () => {
  it('clears all constraints', () => {
    manager.define({
      name: 'c1',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'msg',
    });
    manager.define({
      name: 'c2',
      on: 'invoices',
      expr: { $gt: ['$total', 0] },
      message: 'msg',
    });

    manager.destroy();

    expect(manager.list()).toHaveLength(0);
    expect(manager.get('c1')).toBeUndefined();
    expect(manager.get('c2')).toBeUndefined();
  });

  it('no longer enforces constraints after destroy', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
    });

    manager.destroy();

    // Should pass — no constraints left
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: -1 }, 'insert'),
    ).not.toThrow();
  });
});

// ── Constraints across multiple buckets ──────────────────────────────

describe('constraints across multiple buckets', () => {
  it('manages constraints for multiple buckets independently', () => {
    manager.define({
      name: 'positive_balance',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'Balance must not be negative',
    });
    manager.define({
      name: 'positive_total',
      on: 'invoices',
      expr: { $gt: ['$total', 0] },
      message: 'Total must be positive',
    });

    // Accounts constraint applies to accounts only
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: -1 }, 'insert'),
    ).toThrow(ConstraintViolationError);

    // Invoices constraint applies to invoices only
    expect(() =>
      manager.validate('invoices', { id: '1', issueDate: 'x', dueDate: 'y', total: -5 }, 'insert'),
    ).toThrow(ConstraintViolationError);

    // Valid record for each
    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: 100 }, 'insert'),
    ).not.toThrow();
    expect(() =>
      manager.validate('invoices', { id: '1', issueDate: 'x', dueDate: 'y', total: 50 }, 'insert'),
    ).not.toThrow();
  });

  it('dropping one bucket constraint does not affect others', () => {
    manager.define({
      name: 'c_accounts',
      on: 'accounts',
      expr: { $gte: ['$balance', 0] },
      message: 'msg',
    });
    manager.define({
      name: 'c_invoices',
      on: 'invoices',
      expr: { $gt: ['$total', 0] },
      message: 'msg',
    });

    manager.drop('c_accounts');

    // Accounts constraint no longer enforced
    expect(() =>
      manager.validate('accounts', { id: '1', balance: -1 }, 'insert'),
    ).not.toThrow();

    // Invoices constraint still active
    expect(() =>
      manager.validate('invoices', { id: '1', total: -1 }, 'insert'),
    ).toThrow(ConstraintViolationError);
  });
});

// ── Record + group constraints on same bucket ────────────────────────

describe('mixed record and group constraints', () => {
  it('validate() only checks record-scope, validateGroup() only checks group-scope', async () => {
    await defineTransactionsBucket();

    manager.define({
      name: 'positive_amounts',
      on: 'transactions',
      expr: {
        $and: [
          { $gte: ['$debit', 0] },
          { $gte: ['$credit', 0] },
        ],
      },
      message: 'Amounts must be non-negative',
      scope: 'record',
    });

    manager.define({
      name: 'balanced_transaction',
      on: 'transactions',
      expr: {
        $eq: [
          { $sum: 'debit' },
          { $sum: 'credit' },
        ],
      },
      message: 'Must balance',
      scope: 'group',
      groupBy: 'txRef',
    });

    const validRecord = { id: 't1', txRef: 'TX001', debit: 100, credit: 0 };

    // Record validation passes (amounts are non-negative)
    expect(() =>
      manager.validate('transactions', validRecord, 'insert'),
    ).not.toThrow();

    // Group validation fails (unbalanced)
    await expect(
      manager.validateGroup('transactions', validRecord, 'insert'),
    ).rejects.toThrow(ConstraintViolationError);

    // Negative amount fails record validation
    expect(() =>
      manager.validate('transactions', { id: 't2', txRef: 'TX001', debit: -5, credit: 0 }, 'insert'),
    ).toThrow(ConstraintViolationError);
  });
});

// ── $not constraint ──────────────────────────────────────────────────

describe('$not constraint', () => {
  it('handles negated condition', () => {
    manager.define({
      name: 'not_cancelled',
      on: 'invoices',
      expr: { $not: { $eq: ['$status', 'cancelled'] } },
      message: 'Cannot modify cancelled invoices',
      operations: ['update'],
    });

    // Update non-cancelled: valid
    expect(() =>
      manager.validate(
        'invoices',
        { id: '1', issueDate: 'x', dueDate: 'y', total: 100, status: 'paid' },
        'update',
      ),
    ).not.toThrow();

    // Update cancelled: invalid
    expect(() =>
      manager.validate(
        'invoices',
        { id: '2', issueDate: 'x', dueDate: 'y', total: 100, status: 'cancelled' },
        'update',
      ),
    ).toThrow(ConstraintViolationError);
  });
});

// ── $between constraint ──────────────────────────────────────────────

describe('$between constraint', () => {
  it('validates value within range', () => {
    manager.define({
      name: 'balance_range',
      on: 'accounts',
      expr: { $between: ['$balance', 0, 1_000_000] },
      message: 'Balance must be between 0 and 1,000,000',
    });

    expect(() =>
      manager.validate('accounts', { id: '1', name: 'X', balance: 500 }, 'insert'),
    ).not.toThrow();

    expect(() =>
      manager.validate('accounts', { id: '2', name: 'Y', balance: -1 }, 'insert'),
    ).toThrow(ConstraintViolationError);

    expect(() =>
      manager.validate('accounts', { id: '3', name: 'Z', balance: 2_000_000 }, 'insert'),
    ).toThrow(ConstraintViolationError);
  });
});
