import type { ExpressionEvaluator } from '../expr/index.js';
import type { DerivedViewDefinition, ViewDelta } from './types.js';
import { matchesViewFilter, selectFromRow } from './view-compiler.js';
import { JoinIndex } from './join-index.js';

/** Parsed join condition referencing two aliases. */
interface JoinCondition {
  readonly leftAlias: string;
  readonly leftField: string;
  readonly rightAlias: string;
  readonly rightField: string;
}

/**
 * Maintains join indexes and a composite result index for multi-source views
 * without groupBy. Enables incremental delta application.
 */
export class JoinViewState {
  readonly #aliases: readonly string[];
  readonly #indexes: ReadonlyMap<string, JoinIndex>;
  readonly #joinConditions: readonly JoinCondition[];
  readonly #definition: DerivedViewDefinition;

  /** compositeKey → output record */
  readonly #results = new Map<string, Record<string, unknown>>();
  /** alias:sourceKey → Set of compositeKeys that include this source record */
  readonly #sourceToComposites = new Map<string, Set<string>>();

  constructor(
    definition: DerivedViewDefinition,
    indexes: ReadonlyMap<string, JoinIndex>,
  ) {
    this.#definition = definition;
    this.#aliases = Object.keys(definition.from);
    this.#indexes = indexes;
    this.#joinConditions = this.#parseJoinConditions();
  }

  /** Populate all indexes and build initial results from source data. */
  buildFrom(
    sources: Readonly<Record<string, readonly Record<string, unknown>[]>>,
    evaluator: ExpressionEvaluator,
  ): void {
    this.#results.clear();
    this.#sourceToComposites.clear();

    // Build each alias's join index
    for (const [alias, index] of this.#indexes) {
      index.buildFrom(sources[alias] ?? []);
    }

    // Produce joined rows starting from the first alias
    const firstAlias = this.#aliases[0]!;
    const firstRecords = sources[firstAlias] ?? [];

    for (const record of firstRecords) {
      const partialRows: Record<string, Record<string, unknown>>[] = [
        { [firstAlias]: record },
      ];
      const joined = this.#expandJoin(partialRows, 1);
      this.#addJoinedRows(joined, evaluator);
    }
  }

  /** Apply a single delta incrementally. Returns true if handled. */
  applyDelta(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean {
    const index = this.#indexes.get(delta.alias);
    if (!index) return false;

    switch (delta.type) {
      case 'deleted':
        return this.#handleDelete(delta, index);

      case 'inserted':
        return this.#handleInsert(delta, index, evaluator);

      case 'updated':
        return this.#handleUpdate(delta, index, evaluator);
    }
  }

  allResults(): Record<string, unknown>[] {
    return [...this.#results.values()];
  }

  clear(): void {
    this.#results.clear();
    this.#sourceToComposites.clear();
    for (const index of this.#indexes.values()) {
      index.buildFrom([]);
    }
  }

  get size(): number {
    return this.#results.size;
  }

  // ── Delta handlers ──────────────────────────────────────────────────────

  #handleDelete(delta: ViewDelta, index: JoinIndex): boolean {
    // Remove from join index
    index.removeRecord(delta.key);

    // Remove all composite results involving this source record
    const tag = `${delta.alias}:${String(delta.key)}`;
    const composites = this.#sourceToComposites.get(tag);
    if (composites) {
      for (const ck of composites) {
        this.#results.delete(ck);
        // Clean up other aliases' sourceToComposites references to this ck
        this.#removeCompositeFromOtherAliases(ck, tag);
      }
      this.#sourceToComposites.delete(tag);
    }

    return true;
  }

  #handleInsert(
    delta: ViewDelta,
    index: JoinIndex,
    evaluator: ExpressionEvaluator,
  ): boolean {
    // Add to join index
    index.addRecord(delta.record);

    // Find matching records from other aliases and produce joined rows
    const partialRow = { [delta.alias]: delta.record };
    const joined = this.#expandFromAlias(partialRow, delta.alias);
    this.#addJoinedRows(joined, evaluator);

    return true;
  }

  #handleUpdate(
    delta: ViewDelta,
    index: JoinIndex,
    evaluator: ExpressionEvaluator,
  ): boolean {
    // Remove old results
    this.#handleDelete(
      { ...delta, type: 'deleted', record: delta.oldRecord ?? delta.record },
      index,
    );

    // Re-add the index entry (was removed in handleDelete)
    // and produce new joined rows
    return this.#handleInsert(delta, index, evaluator);
  }

  // ── Join expansion ────────────────────────────────────────────────────

  /**
   * Starting from a partial row containing one alias, expand by joining
   * all other aliases using the join conditions.
   */
  #expandFromAlias(
    partialRow: Record<string, Record<string, unknown>>,
    startAlias: string,
  ): Record<string, Record<string, unknown>>[] {
    let rows = [partialRow];

    for (const alias of this.#aliases) {
      if (alias === startAlias) continue;

      const index = this.#indexes.get(alias);
      if (!index) return [];

      const expanded: Record<string, Record<string, unknown>>[] = [];
      for (const row of rows) {
        const matches = this.#lookupMatches(row, alias, index);
        for (const match of matches) {
          expanded.push({ ...row, [alias]: match });
        }
      }
      rows = expanded;
      if (rows.length === 0) break;
    }

    return rows;
  }

  /**
   * Expand partial rows starting from alias index `fromIdx` onwards.
   * Used during initial buildFrom.
   */
  #expandJoin(
    rows: Record<string, Record<string, unknown>>[],
    fromIdx: number,
  ): Record<string, Record<string, unknown>>[] {
    let result = rows;

    for (let i = fromIdx; i < this.#aliases.length; i++) {
      const alias = this.#aliases[i]!;
      const index = this.#indexes.get(alias);
      if (!index) return [];

      const expanded: Record<string, Record<string, unknown>>[] = [];
      for (const row of result) {
        const matches = this.#lookupMatches(row, alias, index);
        for (const match of matches) {
          expanded.push({ ...row, [alias]: match });
        }
      }
      result = expanded;
      if (result.length === 0) break;
    }

    return result;
  }

  /**
   * For a given partial row and a target alias, find all records in that
   * alias's index that satisfy the join conditions.
   */
  #lookupMatches(
    row: Record<string, Record<string, unknown>>,
    targetAlias: string,
    index: JoinIndex,
  ): Record<string, unknown>[] {
    // Find conditions linking targetAlias to aliases already present in the row
    const relevantConditions = this.#joinConditions.filter(
      (c) =>
        (c.leftAlias === targetAlias && row[c.rightAlias] !== undefined) ||
        (c.rightAlias === targetAlias && row[c.leftAlias] !== undefined),
    );

    if (relevantConditions.length === 0) {
      // Cross join — return all records from index
      return index.allRecords();
    }

    // Use the first condition for the hash lookup
    const primary = relevantConditions[0]!;
    let lookupValue: unknown;
    if (primary.leftAlias === targetAlias) {
      // targetAlias.leftField = existingAlias.rightField
      lookupValue = row[primary.rightAlias]?.[primary.rightField];
    } else {
      // existingAlias.leftField = targetAlias.rightField
      lookupValue = row[primary.leftAlias]?.[primary.leftField];
    }

    const candidates = index.lookup(lookupValue);

    // Apply remaining conditions as filters
    if (relevantConditions.length <= 1) return candidates;

    return candidates.filter((candidate) =>
      relevantConditions.slice(1).every((cond) => {
        if (cond.leftAlias === targetAlias) {
          return candidate[cond.leftField] === row[cond.rightAlias]?.[cond.rightField];
        } else {
          return candidate[cond.rightField] === row[cond.leftAlias]?.[cond.leftField];
        }
      }),
    );
  }

  // ── Result management ─────────────────────────────────────────────────

  /**
   * From fully-joined rows, apply filter + select, and store in result index.
   */
  #addJoinedRows(
    rows: Record<string, Record<string, unknown>>[],
    evaluator: ExpressionEvaluator,
  ): void {
    const where = this.#definition.where;
    const hasFilter = where != null && Object.keys(where).length > 0;

    for (const row of rows) {
      if (hasFilter && !matchesViewFilter(row, where!)) continue;

      const output = selectFromRow(
        row,
        this.#definition.select,
        evaluator,
        this.#aliases as string[],
      );

      const compositeKey = this.#buildCompositeKey(row);
      this.#results.set(compositeKey, output);

      // Track which source records contribute to this composite
      for (const alias of this.#aliases) {
        const record = row[alias];
        if (!record) continue;
        const index = this.#indexes.get(alias);
        if (!index) continue;
        const sourceKey = record[index.sourceKeyField];
        const tag = `${alias}:${String(sourceKey)}`;
        let set = this.#sourceToComposites.get(tag);
        if (!set) {
          set = new Set();
          this.#sourceToComposites.set(tag, set);
        }
        set.add(compositeKey);
      }
    }
  }

  #buildCompositeKey(row: Record<string, Record<string, unknown>>): string {
    const parts: string[] = [];
    for (const alias of this.#aliases) {
      const record = row[alias];
      const index = this.#indexes.get(alias);
      if (record && index) {
        parts.push(`${alias}:${String(record[index.sourceKeyField])}`);
      }
    }
    return parts.join('+');
  }

  #removeCompositeFromOtherAliases(compositeKey: string, excludeTag: string): void {
    for (const [tag, composites] of this.#sourceToComposites) {
      if (tag === excludeTag) continue;
      composites.delete(compositeKey);
      if (composites.size === 0) {
        this.#sourceToComposites.delete(tag);
      }
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────

  #parseJoinConditions(): JoinCondition[] {
    const join = this.#definition.join;
    if (!join) return [];

    return Object.entries(join).map(([left, right]) => {
      const [leftAlias, leftField] = this.#splitAliasField(left);
      const [rightAlias, rightField] = this.#splitAliasField(right);
      return { leftAlias, leftField, rightAlias, rightField };
    });
  }

  #splitAliasField(aliasedField: string): [string, string] {
    const dotIdx = aliasedField.indexOf('.');
    return [aliasedField.slice(0, dotIdx), aliasedField.slice(dotIdx + 1)];
  }

}
