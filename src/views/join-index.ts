/**
 * Hash index for one side of a join.
 *
 * Maintains two maps:
 * - joinValue → sourceKey[] (for lookup by join field value)
 * - sourceKey → { joinValue, record } (for O(1) removal/update by source key)
 */
export class JoinIndex {
  readonly alias: string;
  readonly joinField: string;
  readonly sourceKeyField: string;

  /** joinValue → Set of sourceKeys that have that join value */
  readonly #byJoinValue = new Map<unknown, Set<unknown>>();
  /** sourceKey → { joinValue, record } */
  readonly #bySourceKey = new Map<unknown, { joinValue: unknown; record: Record<string, unknown> }>();

  constructor(alias: string, joinField: string, sourceKeyField: string) {
    this.alias = alias;
    this.joinField = joinField;
    this.sourceKeyField = sourceKeyField;
  }

  /** Populate index from a full set of records. */
  buildFrom(records: readonly Record<string, unknown>[]): void {
    this.#byJoinValue.clear();
    this.#bySourceKey.clear();
    for (const record of records) {
      this.addRecord(record);
    }
  }

  /** Add a single record to the index. */
  addRecord(record: Record<string, unknown>): void {
    const sourceKey = record[this.sourceKeyField];
    const joinValue = record[this.joinField];

    this.#bySourceKey.set(sourceKey, { joinValue, record });

    let bucket = this.#byJoinValue.get(joinValue);
    if (!bucket) {
      bucket = new Set();
      this.#byJoinValue.set(joinValue, bucket);
    }
    bucket.add(sourceKey);
  }

  /** Remove a record by its source key. Returns the removed record or undefined. */
  removeRecord(sourceKey: unknown): Record<string, unknown> | undefined {
    const entry = this.#bySourceKey.get(sourceKey);
    if (!entry) return undefined;

    this.#bySourceKey.delete(sourceKey);

    const bucket = this.#byJoinValue.get(entry.joinValue);
    if (bucket) {
      bucket.delete(sourceKey);
      if (bucket.size === 0) this.#byJoinValue.delete(entry.joinValue);
    }

    return entry.record;
  }

  /** Get the record for a given source key. */
  getRecord(sourceKey: unknown): Record<string, unknown> | undefined {
    return this.#bySourceKey.get(sourceKey)?.record;
  }

  /** Lookup all records matching a join value. */
  lookup(joinValue: unknown): Record<string, unknown>[] {
    const bucket = this.#byJoinValue.get(joinValue);
    if (!bucket) return [];

    const results: Record<string, unknown>[] = [];
    for (const sourceKey of bucket) {
      const entry = this.#bySourceKey.get(sourceKey);
      if (entry) results.push(entry.record);
    }
    return results;
  }

  /** Return all records in the index. Used for cross joins. */
  allRecords(): Record<string, unknown>[] {
    return [...this.#bySourceKey.values()].map((e) => e.record);
  }

  get size(): number {
    return this.#bySourceKey.size;
  }
}
