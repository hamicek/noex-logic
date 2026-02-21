/** Expression — a literal, field reference ($field), or operator. */
export type Expression =
  | number
  | string
  | boolean
  | null
  | ExpressionOperator;

/** Operator — an object with exactly one $-prefixed key. */
export type ExpressionOperator = {
  readonly [key: `$${string}`]: Expression | readonly Expression[];
};

/** Context for expression evaluation — current record + optional variables. */
export interface EvalContext {
  /** Current record (fields accessible via "$fieldName"). */
  readonly record: Record<string, unknown>;
  /** Optional extra variables (for groupBy, aggregation, etc.). */
  readonly vars?: Record<string, unknown>;
}

/** Registered operator function. */
export type OperatorFn = (
  args: unknown,
  ctx: EvalContext,
  evaluate: (expr: Expression, ctx: EvalContext) => unknown,
) => unknown;
