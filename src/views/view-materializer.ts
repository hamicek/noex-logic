import type { ExpressionEvaluator } from '../expr/index.js';
import type { DerivedViewDefinition } from './types.js';
import type { CompiledViewFn } from './view-compiler.js';

/**
 * Manages materialization and subscriber notifications for a single derived view.
 *
 * The materializer holds the compiled view function, caches results,
 * and notifies subscribers when results change after re-execution.
 */
export class ViewMaterializer {
  readonly #definition: DerivedViewDefinition;
  readonly #compiledFn: CompiledViewFn;
  #results: Record<string, unknown>[] = [];
  readonly #subscribers = new Map<
    string,
    (data: Record<string, unknown>[]) => void
  >();

  constructor(definition: DerivedViewDefinition, compiledFn: CompiledViewFn) {
    this.#definition = definition;
    this.#compiledFn = compiledFn;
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
  }
}
