import type { OperatorFn } from '../types.js';

/**
 * Aggregate operators work on arrays of values provided in ctx.vars['$group'].
 * They are designed for use with groupBy in derived views.
 * When no group context is available, they operate on the single record.
 */

function getGroupValues(field: string, ctx: { record: Record<string, unknown>; vars?: Record<string, unknown> }): unknown[] {
  const group = ctx.vars?.['$group'];
  if (Array.isArray(group)) {
    // Field can be prefixed with alias: "alias.field"
    const dotIdx = field.indexOf('.');
    const fieldName = dotIdx >= 0 ? field.slice(dotIdx + 1) : field;
    return group.map((rec) => {
      if (rec !== null && typeof rec === 'object') {
        const obj = rec as Record<string, unknown>;
        // Try full aliased key first (for derived views), then stripped key (backward compat)
        if (dotIdx >= 0 && field in obj) return obj[field];
        return obj[fieldName];
      }
      return undefined;
    });
  }
  // No group — single record
  return [ctx.record[field]];
}

function toNumbers(values: unknown[]): number[] {
  return values
    .filter((v) => v !== null && v !== undefined)
    .map(Number)
    .filter((n) => !Number.isNaN(n));
}

/** $sum: field → sum of field values in group */
export const $sum: OperatorFn = (args, ctx) => {
  const field = String(args);
  const nums = toNumbers(getGroupValues(field, ctx));
  return nums.reduce((acc, n) => acc + n, 0);
};

/** $avg: field → average of field values in group */
export const $avg: OperatorFn = (args, ctx) => {
  const field = String(args);
  const nums = toNumbers(getGroupValues(field, ctx));
  if (nums.length === 0) return 0;
  return nums.reduce((acc, n) => acc + n, 0) / nums.length;
};

/** $min: field → minimum of field values in group */
export const $min: OperatorFn = (args, ctx) => {
  const field = String(args);
  const nums = toNumbers(getGroupValues(field, ctx));
  if (nums.length === 0) return undefined;
  return Math.min(...nums);
};

/** $max: field → maximum of field values in group */
export const $max: OperatorFn = (args, ctx) => {
  const field = String(args);
  const nums = toNumbers(getGroupValues(field, ctx));
  if (nums.length === 0) return undefined;
  return Math.max(...nums);
};

/** $count: field | '*' → count of records in group (or non-null values if field specified) */
export const $count: OperatorFn = (args, ctx) => {
  const field = String(args);
  const group = ctx.vars?.['$group'];

  if (field === '*') {
    return Array.isArray(group) ? group.length : 1;
  }

  const values = getGroupValues(field, ctx);
  return values.filter((v) => v !== null && v !== undefined).length;
};
