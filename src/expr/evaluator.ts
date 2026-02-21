import type { EvalContext, Expression, OperatorFn } from './types.js';

/**
 * Recursive JSON expression evaluator.
 *
 * Evaluates an expression tree against a context (record + optional vars).
 * Supports literals, field references ($fieldName with dot-path),
 * and registered operators.
 */
export class ExpressionEvaluator {
  readonly #operators = new Map<string, OperatorFn>();

  /** Register an operator function under the given $name. */
  registerOperator(name: string, fn: OperatorFn): void {
    this.#operators.set(name, fn);
  }

  /** Check whether an operator is registered. */
  hasOperator(name: string): boolean {
    return this.#operators.has(name);
  }

  /** Get all registered operator names. */
  get operatorNames(): ReadonlySet<string> {
    return new Set(this.#operators.keys());
  }

  /** Evaluate an expression against the given context. */
  evaluate(expr: Expression, ctx: EvalContext): unknown {
    // Null literal
    if (expr === null) {
      return null;
    }

    // Number or boolean literal
    if (typeof expr === 'number' || typeof expr === 'boolean') {
      return expr;
    }

    // String: either field reference ($field) or string literal
    if (typeof expr === 'string') {
      if (expr.startsWith('$')) {
        return this.#resolveField(expr.slice(1), ctx);
      }
      return expr;
    }

    // Operator object: must have exactly one $-key
    if (typeof expr === 'object') {
      return this.#evaluateOperator(expr, ctx);
    }

    return expr;
  }

  /** Resolve a field reference, supporting dot-path notation. */
  #resolveField(path: string, ctx: EvalContext): unknown {
    // Check vars first (they take precedence for explicit variable access)
    if (ctx.vars && path in ctx.vars) {
      return ctx.vars[path];
    }

    const segments = path.split('.');
    let current: unknown = ctx.record;

    for (const segment of segments) {
      if (current === null || current === undefined) {
        return undefined;
      }
      if (typeof current !== 'object') {
        return undefined;
      }
      current = (current as Record<string, unknown>)[segment];
    }

    return current;
  }

  /** Evaluate an operator expression. */
  #evaluateOperator(expr: Record<string, unknown>, ctx: EvalContext): unknown {
    const keys = Object.keys(expr).filter((k) => k.startsWith('$'));

    if (keys.length !== 1) {
      throw new ExpressionError(
        `Expression operator must have exactly one $-prefixed key, got ${keys.length}: ${keys.join(', ')}`,
      );
    }

    const opName = keys[0]!;
    const fn = this.#operators.get(opName);

    if (!fn) {
      throw new ExpressionError(`Unknown operator: ${opName}`);
    }

    const args = (expr as Record<string, unknown>)[opName];
    return fn(args, ctx, (e, c) => this.evaluate(e, c));
  }
}

/** Error thrown during expression evaluation. */
export class ExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpressionError';
  }
}
