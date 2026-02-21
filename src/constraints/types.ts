import type { Expression } from '../expr/types.js';

/** Definition of an integrity constraint on a bucket. */
export interface ConstraintDefinition {
  /** Unique constraint name. */
  readonly name: string;
  /** Bucket the constraint applies to. */
  readonly on: string;
  /** Expression that must evaluate to `true` for the record to be valid. */
  readonly expr: Expression;
  /** Error message returned on constraint violation. */
  readonly message: string;
  /**
   * Scope of the constraint:
   * - `'record'` (default) — evaluated on each record individually.
   * - `'group'` — evaluated over a group of records (requires `groupBy`).
   */
  readonly scope?: 'record' | 'group';
  /** Field to group by (required when `scope` is `'group'`). */
  readonly groupBy?: string;
  /** Operations the constraint applies to. Default: `['insert', 'update']`. */
  readonly operations?: readonly ('insert' | 'update' | 'delete')[];
}
