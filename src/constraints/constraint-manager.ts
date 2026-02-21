import type { Store } from '@hamicek/noex-store';
import type { ExpressionEvaluator } from '../expr/evaluator.js';
import type { EvalContext } from '../expr/types.js';
import { validateExpression } from '../expr/validator.js';
import type { ConstraintDefinition } from './types.js';

const DEFAULT_OPERATIONS: readonly ('insert' | 'update')[] = [
  'insert',
  'update',
];

/**
 * Manages integrity constraints on store buckets.
 *
 * Constraints are boolean expressions evaluated against records before
 * mutations. A record-scope constraint validates individual records,
 * while a group-scope constraint aggregates records by a `groupBy` field
 * and validates the group as a whole.
 *
 * Validation is invoked on-demand (typically by the server layer before
 * forwarding mutations to the store).
 */
export class ConstraintManager {
  readonly #store: Store;
  readonly #evaluator: ExpressionEvaluator;
  readonly #constraints = new Map<string, ConstraintDefinition>();
  /** Constraint names indexed by bucket. */
  readonly #bucketConstraints = new Map<string, Set<string>>();

  constructor(store: Store, evaluator: ExpressionEvaluator) {
    this.#store = store;
    this.#evaluator = evaluator;
  }

  /** Define a new constraint. */
  define(constraint: ConstraintDefinition): void {
    if (this.#constraints.has(constraint.name)) {
      throw new Error(
        `Constraint "${constraint.name}" already exists`,
      );
    }

    // Validate the expression
    const result = validateExpression(constraint.expr);
    if (!result.valid) {
      throw new Error(
        `Invalid expression for constraint "${constraint.name}": ${result.errors.join('; ')}`,
      );
    }

    // Group constraints require groupBy
    const scope = constraint.scope ?? 'record';
    if (scope === 'group' && !constraint.groupBy) {
      throw new Error(
        `Constraint "${constraint.name}" has scope "group" but no groupBy field`,
      );
    }

    this.#constraints.set(constraint.name, constraint);

    let bucketSet = this.#bucketConstraints.get(constraint.on);
    if (!bucketSet) {
      bucketSet = new Set();
      this.#bucketConstraints.set(constraint.on, bucketSet);
    }
    bucketSet.add(constraint.name);
  }

  /** Remove a constraint. */
  drop(name: string): boolean {
    const constraint = this.#constraints.get(name);
    if (!constraint) return false;

    this.#constraints.delete(name);

    const bucketSet = this.#bucketConstraints.get(constraint.on);
    if (bucketSet) {
      bucketSet.delete(name);
      if (bucketSet.size === 0) {
        this.#bucketConstraints.delete(constraint.on);
      }
    }

    return true;
  }

  /** List all constraint definitions. */
  list(): ConstraintDefinition[] {
    return [...this.#constraints.values()];
  }

  /** Get a specific constraint by name. */
  get(name: string): ConstraintDefinition | undefined {
    return this.#constraints.get(name);
  }

  /**
   * Validate a record against all record-scope constraints for the bucket.
   *
   * @throws ConstraintViolationError if any constraint is violated.
   */
  validate(
    bucket: string,
    record: Record<string, unknown>,
    operation: 'insert' | 'update' | 'delete',
  ): void {
    const names = this.#bucketConstraints.get(bucket);
    if (!names) return;

    for (const name of names) {
      const constraint = this.#constraints.get(name)!;
      const scope = constraint.scope ?? 'record';
      if (scope !== 'record') continue;

      const ops = constraint.operations ?? DEFAULT_OPERATIONS;
      if (!ops.includes(operation)) continue;

      const ctx: EvalContext = { record };
      const result = this.#evaluator.evaluate(constraint.expr, ctx);

      if (!result) {
        throw new ConstraintViolationError(
          constraint.name,
          constraint.message,
        );
      }
    }
  }

  /**
   * Validate a record against all group-scope constraints for the bucket.
   *
   * Fetches existing records from the store, builds the group including
   * the new/updated record, and evaluates the constraint over the group
   * using aggregation variables.
   *
   * @throws ConstraintViolationError if any constraint is violated.
   */
  async validateGroup(
    bucket: string,
    record: Record<string, unknown>,
    operation: 'insert' | 'update' | 'delete',
  ): Promise<void> {
    const names = this.#bucketConstraints.get(bucket);
    if (!names) return;

    for (const name of names) {
      const constraint = this.#constraints.get(name)!;
      const scope = constraint.scope ?? 'record';
      if (scope !== 'group') continue;

      const ops = constraint.operations ?? DEFAULT_OPERATIONS;
      if (!ops.includes(operation)) continue;

      const groupBy = constraint.groupBy!;
      const groupValue = record[groupBy];

      // Fetch existing records in the same group
      const allRecords = this.#store.hasBucket(bucket)
        ? await this.#store.bucket(bucket).all()
        : [];

      const bucketDef = this.#store.getBucketSchema(bucket);
      const keyField = bucketDef?.key ?? 'id';
      const recordKey = record[keyField];

      // Build the group: existing records with same groupBy value,
      // replacing/adding the current record as appropriate
      const groupRecords: Record<string, unknown>[] = [];
      let replacedExisting = false;

      for (const existing of allRecords) {
        const existingRecord = existing as Record<string, unknown>;
        if (existingRecord[groupBy] !== groupValue) continue;

        if (recordKey !== undefined && existingRecord[keyField] === recordKey) {
          // Replace the existing record with the new version
          if (operation !== 'delete') {
            groupRecords.push(record);
          }
          replacedExisting = true;
        } else {
          groupRecords.push(existingRecord);
        }
      }

      // If inserting a new record that wasn't found, add it
      if (!replacedExisting && operation !== 'delete') {
        groupRecords.push(record);
      }

      // Build aggregation context over the group
      const vars = this.#buildGroupVars(groupRecords);
      const ctx: EvalContext = { record: {}, vars };
      const result = this.#evaluator.evaluate(constraint.expr, ctx);

      if (!result) {
        throw new ConstraintViolationError(
          constraint.name,
          constraint.message,
        );
      }
    }
  }

  /** Remove all constraints and clean up. */
  destroy(): void {
    this.#constraints.clear();
    this.#bucketConstraints.clear();
  }

  // ── Private ──────────────────────────────────────────────────────

  /**
   * Build aggregate variables from a group of records.
   *
   * Produces `_group` (the raw array) and `_count` for the expression
   * evaluator's vars context. Individual field aggregates are computed
   * by the aggregate operators ($sum, $avg, etc.) which receive the
   * group array via vars._group.
   */
  #buildGroupVars(
    records: Record<string, unknown>[],
  ): Record<string, unknown> {
    return {
      $group: records,
      $count: records.length,
    };
  }
}

/** Error thrown when a constraint is violated. */
export class ConstraintViolationError extends Error {
  readonly constraintName: string;

  constructor(constraintName: string, message: string) {
    super(message);
    this.name = 'ConstraintViolationError';
    this.constraintName = constraintName;
  }
}
