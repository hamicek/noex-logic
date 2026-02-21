/**
 * Maintains a sourceKey → output record index for single-source views.
 *
 * Used by the incremental-simple strategy to apply deltas without
 * re-fetching and re-processing all source records.
 */
export class SimpleViewState {
  readonly #index = new Map<unknown, Record<string, unknown>>();
  readonly alias: string;
  readonly keyField: string;

  constructor(alias: string, keyField: string) {
    this.alias = alias;
    this.keyField = keyField;
  }

  addResult(key: unknown, result: Record<string, unknown>): void {
    this.#index.set(key, result);
  }

  removeResult(key: unknown): boolean {
    return this.#index.delete(key);
  }

  allResults(): Record<string, unknown>[] {
    return [...this.#index.values()];
  }

  clear(): void {
    this.#index.clear();
  }

  get size(): number {
    return this.#index.size;
  }
}
