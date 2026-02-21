import type { Expression } from '../expr/types.js';

/** Definition of a single computed field. */
export interface ComputedFieldDefinition {
  /** Fields that the computation depends on. */
  readonly depends: readonly string[];
  /** Expression to evaluate (JSON expression tree). */
  readonly expr: Expression;
}

/** Configuration for computed fields on a bucket. */
export interface ComputedFieldsConfig {
  /** Bucket name. */
  readonly bucket: string;
  /** Map: fieldName → definition. */
  readonly fields: Record<string, ComputedFieldDefinition>;
}
