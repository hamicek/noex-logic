import type { Expression } from './types.js';

const MAX_DEPTH = 50;
const MAX_WIDTH = 1000;

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  referencedFields: Set<string>;
}

/** Operator argument shape descriptors for validation. */
interface OperatorSpec {
  /** 'single' = single expression, 'pair' = [a,b], 'triple' = [a,b,c], 'array' = [...], 'expr_and_array' = [expr, [...exprs]], 'any' = no restriction */
  readonly args: 'single' | 'pair' | 'triple' | 'array' | 'expr_and_array' | 'any';
}

const KNOWN_OPERATORS: Record<string, OperatorSpec> = {
  // Arithmetic
  $add: { args: 'pair' },
  $subtract: { args: 'pair' },
  $multiply: { args: 'pair' },
  $divide: { args: 'pair' },
  $mod: { args: 'pair' },
  $abs: { args: 'single' },
  $round: { args: 'any' }, // single or [a, decimals]
  $floor: { args: 'single' },
  $ceil: { args: 'single' },

  // Comparison
  $eq: { args: 'pair' },
  $neq: { args: 'pair' },
  $gt: { args: 'pair' },
  $gte: { args: 'pair' },
  $lt: { args: 'pair' },
  $lte: { args: 'pair' },
  $between: { args: 'triple' },
  $in: { args: 'expr_and_array' }, // [value, [...options]]

  // Logical
  $and: { args: 'array' },
  $or: { args: 'array' },
  $not: { args: 'single' },
  $cond: { args: 'triple' },

  // String
  $concat: { args: 'array' },
  $upper: { args: 'single' },
  $lower: { args: 'single' },
  $length: { args: 'single' },
  $trim: { args: 'single' },
  $substring: { args: 'any' }, // [str, start, len?]

  // Date
  $now: { args: 'any' },
  $year: { args: 'single' },
  $month: { args: 'single' },
  $day: { args: 'single' },
  $daysBetween: { args: 'pair' },
  $dateAdd: { args: 'triple' },

  // Aggregate
  $sum: { args: 'single' },
  $avg: { args: 'single' },
  $min: { args: 'single' },
  $max: { args: 'single' },
  $count: { args: 'single' },
};

/** Validate an expression tree before evaluation. */
export function validateExpression(
  expr: Expression,
  maxDepth: number = MAX_DEPTH,
  maxWidth: number = MAX_WIDTH,
): ValidationResult {
  const errors: string[] = [];
  const referencedFields = new Set<string>();

  walk(expr, 0);

  return { valid: errors.length === 0, errors, referencedFields };

  function walk(node: Expression, depth: number): void {
    if (depth > maxDepth) {
      errors.push(`Maximum nesting depth (${maxDepth}) exceeded`);
      return;
    }

    // Null, number, boolean — always valid
    if (node === null || typeof node === 'number' || typeof node === 'boolean') {
      return;
    }

    // String — field reference or literal
    if (typeof node === 'string') {
      if (node.startsWith('$')) {
        const field = node.slice(1);
        if (field.length === 0) {
          errors.push('Empty field reference "$"');
        } else {
          referencedFields.add(field);
        }
      }
      return;
    }

    // Operator object
    if (typeof node === 'object') {
      const opKeys = Object.keys(node).filter((k) => k.startsWith('$'));
      const nonOpKeys = Object.keys(node).filter((k) => !k.startsWith('$'));

      if (nonOpKeys.length > 0) {
        errors.push(`Unexpected non-operator keys in expression: ${nonOpKeys.join(', ')}`);
      }

      if (opKeys.length === 0) {
        errors.push('Expression object has no operator ($-prefixed) key');
        return;
      }

      if (opKeys.length > 1) {
        errors.push(`Expression must have exactly one operator key, got: ${opKeys.join(', ')}`);
        return;
      }

      const opName = opKeys[0]!;
      const spec = KNOWN_OPERATORS[opName];

      if (!spec) {
        errors.push(`Unknown operator: ${opName}`);
        return;
      }

      const args = (node as Record<string, unknown>)[opName];

      validateOperatorArgs(opName, spec, args, depth);
      return;
    }

    errors.push(`Invalid expression type: ${typeof node}`);
  }

  function validateOperatorArgs(opName: string, spec: OperatorSpec, args: unknown, depth: number): void {
    switch (spec.args) {
      case 'single': {
        if (Array.isArray(args)) {
          errors.push(`${opName}: expected a single expression, got an array`);
          return;
        }
        walk(args as Expression, depth + 1);
        break;
      }
      case 'pair': {
        if (!Array.isArray(args) || args.length < 2) {
          errors.push(`${opName}: expected an array of 2 elements`);
          return;
        }
        if (args.length > 2) {
          errors.push(`${opName}: expected 2 elements, got ${args.length}`);
        }
        walk(args[0] as Expression, depth + 1);
        walk(args[1] as Expression, depth + 1);
        break;
      }
      case 'triple': {
        if (!Array.isArray(args) || args.length < 3) {
          errors.push(`${opName}: expected an array of 3 elements`);
          return;
        }
        if (args.length > 3) {
          errors.push(`${opName}: expected 3 elements, got ${args.length}`);
        }
        walk(args[0] as Expression, depth + 1);
        walk(args[1] as Expression, depth + 1);
        walk(args[2] as Expression, depth + 1);
        break;
      }
      case 'array': {
        if (!Array.isArray(args)) {
          errors.push(`${opName}: expected an array`);
          return;
        }
        if (args.length > maxWidth) {
          errors.push(`${opName}: too many arguments (${args.length}, max ${maxWidth})`);
          return;
        }
        for (const item of args) {
          walk(item as Expression, depth + 1);
        }
        break;
      }
      case 'expr_and_array': {
        // [expression, [...expressions]] — first arg is an expr, second is a literal array of exprs
        if (!Array.isArray(args) || args.length < 2) {
          errors.push(`${opName}: expected an array of [expression, [...values]]`);
          return;
        }
        walk(args[0] as Expression, depth + 1);
        const list = args[1];
        if (!Array.isArray(list)) {
          errors.push(`${opName}: second argument must be an array`);
          return;
        }
        if (list.length > maxWidth) {
          errors.push(`${opName}: too many arguments (${list.length}, max ${maxWidth})`);
          return;
        }
        for (const item of list) {
          walk(item as Expression, depth + 1);
        }
        break;
      }
      case 'any': {
        if (Array.isArray(args)) {
          if (args.length > maxWidth) {
            errors.push(`${opName}: too many arguments (${args.length}, max ${maxWidth})`);
            return;
          }
          for (const item of args) {
            walk(item as Expression, depth + 1);
          }
        } else if (args !== null && args !== undefined && typeof args !== 'boolean') {
          walk(args as Expression, depth + 1);
        }
        break;
      }
    }
  }
}
