import type { ExpressionEvaluator } from '../expr/index.js';
import type { DerivedViewDefinition, ViewDelta } from './types.js';
import type { CompiledViewFn } from './view-compiler.js';
import { matchesViewFilter, selectFromRow, applyOrderBy } from './view-compiler.js';
import type { SimpleViewState } from './view-state.js';

/**
 * Manages materialization and subscriber notifications for a single derived view.
 *
 * The materializer holds the compiled view function, caches results,
 * and notifies subscribers when results change after re-execution.
 * For incremental-simple views, it also maintains a key→result index
 * to apply deltas without full recomputation.
 */
export class ViewMaterializer {
  readonly #definition: DerivedViewDefinition;
  readonly #compiledFn: CompiledViewFn;
  readonly #viewState: SimpleViewState | null;
  #results: Record<string, unknown>[] = [];
  readonly #subscribers = new Map<
    string,
    (data: Record<string, unknown>[]) => void
  >();

  constructor(
    definition: DerivedViewDefinition,
    compiledFn: CompiledViewFn,
    viewState?: SimpleViewState,
  ) {
    this.#definition = definition;
    this.#compiledFn = compiledFn;
    this.#viewState = viewState ?? null;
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
   * Apply a single delta incrementally. Returns true if handled,
   * false to signal the caller should fall back to full recompute.
   */
  applyDelta(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean {
    const vs = this.#viewState;
    if (!vs) return false;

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

    this.#rebuildFromIndex();
    return true;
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
  }

  /**
   * Rebuild #results from the index, applying orderBy + limit,
   * and notify all subscribers.
   */
  #rebuildFromIndex(): void {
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
}
