import type { Expression } from '../expr/index.js';

/** Definition of a derived view — a cross-bucket query with joins, filters, and expressions. */
export interface DerivedViewDefinition {
  /** Unique name for this view. */
  readonly name: string;
  /** Alias → bucket name (or '@viewName' for view-to-view reference). */
  readonly from: Record<string, string>;
  /** Join conditions: { 'alias.field': 'alias.field' }. */
  readonly join?: Record<string, string>;
  /** Filter conditions with alias-prefixed field names. Supports WhereFilter operators. */
  readonly where?: Record<string, unknown>;
  /** Fields to group by (for aggregations). Uses 'alias.field' format. */
  readonly groupBy?: string | readonly string[];
  /** Output fields: { outputField: 'alias.field' | Expression }. */
  readonly select: Record<string, string | Expression>;
  /** If true, automatically re-compute when source data changes. */
  readonly reactive?: boolean;
  /** Sort order for results. */
  readonly orderBy?: readonly OrderBySpec[];
  /** Maximum number of result records. */
  readonly limit?: number;
}

export interface OrderBySpec {
  readonly field: string;
  readonly direction?: 'asc' | 'desc';
}

export interface DerivedViewInfo {
  readonly name: string;
  readonly from: Record<string, string>;
  readonly reactive: boolean;
  readonly resultCount: number;
}

/**
 * Represents a single change event mapped to a specific view alias.
 * Built from a BucketEvent by resolving which alias the bucket corresponds to.
 */
export interface ViewDelta {
  readonly type: 'inserted' | 'updated' | 'deleted';
  readonly bucket: string;
  readonly alias: string;
  readonly key: unknown;
  readonly record: Record<string, unknown>;
  readonly oldRecord?: Record<string, unknown>;
}

export interface DerivedViewExplanation {
  readonly name: string;
  readonly sources: Record<string, string>;
  readonly joins: Record<string, string>;
  readonly filters: Record<string, unknown>;
  readonly groupBy: readonly string[];
  readonly select: Record<string, string | Expression>;
  readonly dependencies: readonly string[];
}
