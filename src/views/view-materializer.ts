import type { ExpressionEvaluator } from '../expr/index.js';
import type { DerivedViewDefinition, ViewDelta } from './types.js';
import type { CompiledViewFn } from './view-compiler.js';
import { matchesViewFilter, selectFromRow, applyOrderBy } from './view-compiler.js';
import type { SimpleViewState } from './view-state.js';
import type { JoinViewState } from './join-view-state.js';
import type { AggregateViewState } from './aggregate-state.js';

/**
 * Manages materialization and subscriber notifications for a single derived view.
 *
 * The materializer holds the compiled view function, caches results,
 * and notifies subscribers when results change after re-execution.
 * For incremental views, it also maintains a state index
 * to apply deltas without full recomputation.
 */
export class ViewMaterializer {
  readonly #definition: DerivedViewDefinition;
  readonly #compiledFn: CompiledViewFn;
  readonly #viewState: SimpleViewState | null;
  readonly #joinState: JoinViewState | null;
  readonly #aggregateState: AggregateViewState | null;
  #results: Record<string, unknown>[] = [];
  readonly #subscribers = new Map<
    string,
    (data: Record<string, unknown>[]) => void
  >();

  constructor(
    definition: DerivedViewDefinition,
    compiledFn: CompiledViewFn,
    viewState?: SimpleViewState,
    joinState?: JoinViewState,
    aggregateState?: AggregateViewState,
  ) {
    this.#definition = definition;
    this.#compiledFn = compiledFn;
    this.#viewState = viewState ?? null;
    this.#joinState = joinState ?? null;
    this.#aggregateState = aggregateState ?? null;
  }

  get results(): readonly Record<string, unknown>[] {
    return this.#results;
  }

  get definition(): DerivedViewDefinition {
    return this.#definition;
  }

  get subscriberCount(): number {
    return this.#subscribers.size;
  }

  get viewState(): SimpleViewState | null {
    return this.#viewState;
  }

  get joinState(): JoinViewState | null {
    return this.#joinState;
  }

  get aggregateState(): AggregateViewState | null {
    return this.#aggregateState;
  }

  /**
   * Execute the compiled view function with the given source data.
   * Updates the cached results and notifies all subscribers.
   */
  execute(
    sources: Readonly<Record<string, readonly Record<string, unknown>[]>>,
    evaluator: ExpressionEvaluator,
  ): void {
    this.#results = this.#compiledFn(sources, evaluator);

    for (const callback of this.#subscribers.values()) {
      callback([...this.#results]);
    }
  }

  /**
   * Populate the SimpleViewState index from source records.
   * Called after initial execute() and after full recompute fallback
   * to keep the index in sync for subsequent incremental deltas.
   */
  populateIndex(
    sourceRecords: readonly Record<string, unknown>[],
    evaluator: ExpressionEvaluator,
  ): void {
    const vs = this.#viewState;
    if (!vs) return;

    vs.clear();
    const aliases = [vs.alias];
    const where = this.#definition.where;
    const hasFilter = where != null && Object.keys(where).length > 0;

    for (const record of sourceRecords) {
      const row = { [vs.alias]: record };
      if (hasFilter && !matchesViewFilter(row, where!)) continue;
      const output = selectFromRow(
        row,
        this.#definition.select,
        evaluator,
        aliases,
      );
      vs.addResult(record[vs.keyField], output);
    }
  }

  /**
   * Populate the JoinViewState from all source data.
   * Called after initial execute() and after full recompute fallback.
   */
  populateJoinIndex(
    sources: Readonly<Record<string, readonly Record<string, unknown>[]>>,
    evaluator: ExpressionEvaluator,
  ): void {
    this.#joinState?.buildFrom(sources, evaluator);
  }

  /**
   * Populate the AggregateViewState from source records.
   * Called after initial execute() and after full recompute fallback.
   */
  populateAggregateIndex(
    sourceRecords: readonly Record<string, unknown>[],
    evaluator: ExpressionEvaluator,
  ): void {
    this.#aggregateState?.buildFrom(sourceRecords, evaluator);
  }

  /**
   * Apply a single delta incrementally. Returns true if handled,
   * false to signal the caller should fall back to full recompute.
   */
  applyDelta(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean {
    if (this.#viewState) {
      return this.#applySimpleDelta(delta, evaluator);
    }
    if (this.#joinState) {
      return this.#applyJoinDelta(delta, evaluator);
    }
    if (this.#aggregateState) {
      return this.#applyAggregateDelta(delta, evaluator);
    }
    return false;
  }

  subscribe(
    id: string,
    callback: (data: Record<string, unknown>[]) => void,
  ): void {
    this.#subscribers.set(id, callback);
  }

  unsubscribe(id: string): boolean {
    return this.#subscribers.delete(id);
  }

  destroy(): void {
    this.#subscribers.clear();
    this.#results = [];
    this.#viewState?.clear();
    this.#joinState?.clear();
    this.#aggregateState?.clear();
  }

  // ── Private: Simple delta ─────────────────────────────────────────────

  #applySimpleDelta(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean {
    const vs = this.#viewState!;
    const aliases = [vs.alias];
    const where = this.#definition.where;
    const hasFilter = where != null && Object.keys(where).length > 0;

    switch (delta.type) {
      case 'deleted':
        vs.removeResult(delta.key);
        break;

      case 'inserted': {
        const row = { [vs.alias]: delta.record };
        if (!hasFilter || matchesViewFilter(row, where!)) {
          const output = selectFromRow(
            row,
            this.#definition.select,
            evaluator,
            aliases,
          );
          vs.addResult(delta.key, output);
        }
        break;
      }

      case 'updated': {
        vs.removeResult(delta.key);
        const row = { [vs.alias]: delta.record };
        if (!hasFilter || matchesViewFilter(row, where!)) {
          const output = selectFromRow(
            row,
            this.#definition.select,
            evaluator,
            aliases,
          );
          vs.addResult(delta.key, output);
        }
        break;
      }
    }

    this.#rebuildFromSimpleIndex();
    return true;
  }

  // ── Private: Join delta ───────────────────────────────────────────────

  #applyJoinDelta(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean {
    const js = this.#joinState!;
    if (!js.applyDelta(delta, evaluator)) return false;

    this.#rebuildFromJoinIndex();
    return true;
  }

  // ── Private: Aggregate delta ────────────────────────────────────────

  #applyAggregateDelta(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean {
    const as = this.#aggregateState!;
    if (!as.applyDelta(delta, evaluator)) return false;

    this.#rebuildFromAggregateIndex();
    return true;
  }

  // ── Private: Rebuild from indexes ─────────────────────────────────────

  #rebuildFromSimpleIndex(): void {
    const vs = this.#viewState;
    if (!vs) return;

    let results = vs.allResults();

    if (this.#definition.orderBy && this.#definition.orderBy.length > 0) {
      results = applyOrderBy(results, this.#definition.orderBy);
    }
    if (this.#definition.limit !== undefined && this.#definition.limit >= 0) {
      results = results.slice(0, this.#definition.limit);
    }

    this.#results = results;

    for (const callback of this.#subscribers.values()) {
      callback([...this.#results]);
    }
  }

  #rebuildFromJoinIndex(): void {
    const js = this.#joinState;
    if (!js) return;

    let results = js.allResults();

    if (this.#definition.orderBy && this.#definition.orderBy.length > 0) {
      results = applyOrderBy(results, this.#definition.orderBy);
    }
    if (this.#definition.limit !== undefined && this.#definition.limit >= 0) {
      results = results.slice(0, this.#definition.limit);
    }

    this.#results = results;

    for (const callback of this.#subscribers.values()) {
      callback([...this.#results]);
    }
  }

  #rebuildFromAggregateIndex(): void {
    const as = this.#aggregateState;
    if (!as) return;

    let results = as.allResults();

    if (this.#definition.orderBy && this.#definition.orderBy.length > 0) {
      results = applyOrderBy(results, this.#definition.orderBy);
    }
    if (this.#definition.limit !== undefined && this.#definition.limit >= 0) {
      results = results.slice(0, this.#definition.limit);
    }

    this.#results = results;

    for (const callback of this.#subscribers.values()) {
      callback([...this.#results]);
    }
  }
}
