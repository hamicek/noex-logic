import type { Expression, EvalContext } from './expr/types.js';
import type { ValidationResult } from './expr/validator.js';
import type { ComputedFieldDefinition, ComputedFieldsConfig } from './computed/types.js';
import type {
  DerivedViewDefinition,
  DerivedViewExplanation,
  DerivedViewInfo,
} from './views/types.js';
import type { ConstraintDefinition } from './constraints/types.js';
import type { LogicConfig } from './types.js';
import { ExpressionEvaluator } from './expr/evaluator.js';
import { registerBuiltinOperators } from './expr/operators/index.js';
import { validateExpression } from './expr/validator.js';
import { ComputedManager } from './computed/computed-manager.js';
import { ViewManager } from './views/view-manager.js';
import { ConstraintManager } from './constraints/constraint-manager.js';
import { LogicPersistence } from './logic-persistence.js';

/**
 * Main orchestrator for the declarative logic layer.
 *
 * Provides a unified API for computed fields, derived views, and integrity
 * constraints, all powered by a shared expression evaluator. Optionally
 * persists definitions via a StorageAdapter so they survive restarts.
 */
export class Logic {
  readonly #evaluator: ExpressionEvaluator;
  readonly #computed: ComputedManager;
  readonly #views: ViewManager;
  readonly #constraints: ConstraintManager;
  readonly #persistence: LogicPersistence | undefined;

  private constructor(
    evaluator: ExpressionEvaluator,
    computed: ComputedManager,
    views: ViewManager,
    constraints: ConstraintManager,
    persistence: LogicPersistence | undefined,
  ) {
    this.#evaluator = evaluator;
    this.#computed = computed;
    this.#views = views;
    this.#constraints = constraints;
    this.#persistence = persistence;
  }

  /**
   * Create and start a Logic instance.
   *
   * If a persistence adapter is provided, previously saved definitions
   * are automatically restored (constraints first, then computed fields,
   * then views — so that constraint validation is active before any
   * computed recomputations trigger).
   */
  static async start(config: LogicConfig): Promise<Logic> {
    const evaluator = new ExpressionEvaluator();
    registerBuiltinOperators(evaluator);

    const computed = new ComputedManager(config.store, evaluator);
    const views = new ViewManager(config.store, evaluator);
    const constraints = new ConstraintManager(config.store, evaluator);

    const persistence = config.persistence
      ? new LogicPersistence(config.persistence)
      : undefined;

    const logic = new Logic(
      evaluator,
      computed,
      views,
      constraints,
      persistence,
    );

    if (persistence) {
      await logic.#restore(persistence);
    }

    return logic;
  }

  // ── Computed Fields ────────────────────────────────────────────────

  async defineComputed(
    bucket: string,
    fields: Record<string, ComputedFieldDefinition>,
  ): Promise<void> {
    const config: ComputedFieldsConfig = { bucket, fields };
    await this.#computed.define(config);
    await this.#persistence?.saveComputed(config);
  }

  async dropComputed(bucket: string): Promise<boolean> {
    const dropped = this.#computed.drop(bucket);
    if (dropped) {
      await this.#persistence?.deleteComputed(bucket);
    }
    return dropped;
  }

  getComputed(bucket: string): ComputedFieldsConfig | undefined {
    return this.#computed.get(bucket);
  }

  listComputed(): ComputedFieldsConfig[] {
    return this.#computed.list();
  }

  // ── Derived Views ──────────────────────────────────────────────────

  async defineView(definition: DerivedViewDefinition): Promise<void> {
    await this.#views.define(definition);
    await this.#persistence?.saveView(definition);
  }

  async dropView(name: string): Promise<boolean> {
    const dropped = this.#views.drop(name);
    if (dropped) {
      await this.#persistence?.deleteView(name);
    }
    return dropped;
  }

  queryView(name: string): Record<string, unknown>[] {
    return this.#views.query(name);
  }

  subscribeView(
    name: string,
    callback: (data: Record<string, unknown>[]) => void,
  ): () => void {
    return this.#views.subscribe(name, callback);
  }

  explainView(name: string): DerivedViewExplanation {
    return this.#views.explain(name);
  }

  listViews(): DerivedViewInfo[] {
    return this.#views.list();
  }

  // ── Constraints ────────────────────────────────────────────────────

  async defineConstraint(constraint: ConstraintDefinition): Promise<void> {
    this.#constraints.define(constraint);
    await this.#persistence?.saveConstraint(constraint);
  }

  async dropConstraint(name: string): Promise<boolean> {
    const dropped = this.#constraints.drop(name);
    if (dropped) {
      await this.#persistence?.deleteConstraint(name);
    }
    return dropped;
  }

  getConstraint(name: string): ConstraintDefinition | undefined {
    return this.#constraints.get(name);
  }

  listConstraints(): ConstraintDefinition[] {
    return this.#constraints.list();
  }

  /**
   * Validate a record against all record-scope constraints for the bucket.
   * @throws ConstraintViolationError if any constraint is violated.
   */
  validateRecord(
    bucket: string,
    record: Record<string, unknown>,
    operation: 'insert' | 'update' | 'delete',
  ): void {
    this.#constraints.validate(bucket, record, operation);
  }

  /**
   * Validate a record against all group-scope constraints for the bucket.
   * @throws ConstraintViolationError if any constraint is violated.
   */
  async validateGroup(
    bucket: string,
    record: Record<string, unknown>,
    operation: 'insert' | 'update' | 'delete',
  ): Promise<void> {
    await this.#constraints.validateGroup(bucket, record, operation);
  }

  // ── Expression (utility) ───────────────────────────────────────────

  evaluateExpression(expr: Expression, ctx: EvalContext): unknown {
    return this.#evaluator.evaluate(expr, ctx);
  }

  validateExpression(expr: Expression): ValidationResult {
    return validateExpression(expr);
  }

  // ── Lifecycle ──────────────────────────────────────────────────────

  /**
   * Wait for all pending computed recomputations and view refreshes.
   */
  async settle(): Promise<void> {
    await this.#computed.settle();
    await this.#views.settle();
  }

  /**
   * Destroy the Logic instance — cleans up all managers and event listeners.
   */
  async destroy(): Promise<void> {
    await this.#computed.destroy();
    await this.#views.destroy();
    this.#constraints.destroy();
  }

  // ── Private ────────────────────────────────────────────────────────

  async #restore(persistence: LogicPersistence): Promise<void> {
    // 1. Restore constraints first (so validation is active before mutations)
    const constraints = await persistence.loadAllConstraints();
    for (const constraint of constraints) {
      this.#constraints.define(constraint);
    }

    // 2. Restore computed fields
    const computedConfigs = await persistence.loadAllComputed();
    for (const config of computedConfigs) {
      await this.#computed.define(config);
    }

    // 3. Restore views last (they may reference computed values)
    const views = await persistence.loadAllViews();
    for (const view of views) {
      await this.#views.define(view);
    }
  }
}
