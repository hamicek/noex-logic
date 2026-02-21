import type { EvalContext, Expression, ExpressionEvaluator } from '../expr/index.js';
import type { DerivedViewDefinition, ViewDelta } from './types.js';
import { matchesViewFilter } from './view-compiler.js';

type JoinedRow = Readonly<Record<string, Record<string, unknown>>>;

/**
 * Maintains per-group state for incremental aggregation of single-source views.
 *
 * Stores source rows indexed by source key, tracks group membership,
 * and recomputes only affected groups when deltas arrive.
 */
export class AggregateViewState {
  readonly #alias: string;
  readonly #keyField: string;
  readonly #groupByFields: readonly string[];
  readonly #definition: DerivedViewDefinition;

  /** sourceKey → source record */
  readonly #sourceRows = new Map<unknown, Record<string, unknown>>();
  /** sourceKey → groupKey */
  readonly #sourceToGroup = new Map<unknown, string>();
  /** groupKey → Set<sourceKey> */
  readonly #groupMembers = new Map<string, Set<unknown>>();
  /** groupKey → output record */
  readonly #groupResults = new Map<string, Record<string, unknown>>();

  constructor(
    alias: string,
    keyField: string,
    groupByFields: readonly string[],
    definition: DerivedViewDefinition,
  ) {
    this.#alias = alias;
    this.#keyField = keyField;
    this.#groupByFields = groupByFields;
    this.#definition = definition;
  }

  get alias(): string {
    return this.#alias;
  }

  get keyField(): string {
    return this.#keyField;
  }

  /**
   * Build the aggregate state from source records.
   * Called after initial execute() and after full recompute fallback.
   */
  buildFrom(
    sourceRecords: readonly Record<string, unknown>[],
    evaluator: ExpressionEvaluator,
  ): void {
    this.#sourceRows.clear();
    this.#sourceToGroup.clear();
    this.#groupMembers.clear();
    this.#groupResults.clear();

    const where = this.#definition.where;
    const hasFilter = where != null && Object.keys(where).length > 0;

    for (const record of sourceRecords) {
      const row: JoinedRow = { [this.#alias]: record };
      if (hasFilter && !matchesViewFilter(row, where!)) continue;

      const sourceKey = record[this.#keyField];
      const groupKey = this.#computeGroupKey(row);

      this.#sourceRows.set(sourceKey, record);
      this.#sourceToGroup.set(sourceKey, groupKey);

      let members = this.#groupMembers.get(groupKey);
      if (!members) {
        members = new Set();
        this.#groupMembers.set(groupKey, members);
      }
      members.add(sourceKey);
    }

    // Compute output for each group
    for (const groupKey of this.#groupMembers.keys()) {
      this.#recomputeGroup(groupKey, evaluator);
    }
  }

  /**
   * Apply a delta incrementally. Returns true if handled.
   */
  applyDelta(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean {
    switch (delta.type) {
      case 'inserted':
        return this.#handleInsert(delta, evaluator);
      case 'deleted':
        return this.#handleDelete(delta, evaluator);
      case 'updated':
        return this.#handleUpdate(delta, evaluator);
    }
  }

  allResults(): Record<string, unknown>[] {
    return [...this.#groupResults.values()];
  }

  clear(): void {
    this.#sourceRows.clear();
    this.#sourceToGroup.clear();
    this.#groupMembers.clear();
    this.#groupResults.clear();
  }

  get size(): number {
    return this.#groupResults.size;
  }

  // ── Delta handlers ────────────────────────────────────────────────────

  #handleInsert(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean {
    const where = this.#definition.where;
    const hasFilter = where != null && Object.keys(where).length > 0;
    const row: JoinedRow = { [this.#alias]: delta.record };

    if (hasFilter && !matchesViewFilter(row, where!)) return true;

    const sourceKey = delta.key;
    const groupKey = this.#computeGroupKey(row);

    this.#sourceRows.set(sourceKey, delta.record);
    this.#sourceToGroup.set(sourceKey, groupKey);

    let members = this.#groupMembers.get(groupKey);
    if (!members) {
      members = new Set();
      this.#groupMembers.set(groupKey, members);
    }
    members.add(sourceKey);

    this.#recomputeGroup(groupKey, evaluator);
    return true;
  }

  #handleDelete(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean {
    const sourceKey = delta.key;
    const groupKey = this.#sourceToGroup.get(sourceKey);
    if (groupKey === undefined) return true; // wasn't in any group (filtered out)

    this.#sourceRows.delete(sourceKey);
    this.#sourceToGroup.delete(sourceKey);

    const members = this.#groupMembers.get(groupKey);
    if (members) {
      members.delete(sourceKey);
      if (members.size === 0) {
        this.#groupMembers.delete(groupKey);
        this.#groupResults.delete(groupKey);
      } else {
        this.#recomputeGroup(groupKey, evaluator);
      }
    }

    return true;
  }

  #handleUpdate(delta: ViewDelta, evaluator: ExpressionEvaluator): boolean {
    const sourceKey = delta.key;
    const where = this.#definition.where;
    const hasFilter = where != null && Object.keys(where).length > 0;

    const oldGroupKey = this.#sourceToGroup.get(sourceKey);
    const newRow: JoinedRow = { [this.#alias]: delta.record };
    const newPassesFilter = !hasFilter || matchesViewFilter(newRow, where!);

    // Remove from old group (if it was present)
    if (oldGroupKey !== undefined) {
      this.#sourceRows.delete(sourceKey);
      this.#sourceToGroup.delete(sourceKey);

      const members = this.#groupMembers.get(oldGroupKey);
      if (members) {
        members.delete(sourceKey);
        if (members.size === 0) {
          this.#groupMembers.delete(oldGroupKey);
          this.#groupResults.delete(oldGroupKey);
        }
      }
    }

    // Add to new group (if passes filter)
    if (newPassesFilter) {
      const newGroupKey = this.#computeGroupKey(newRow);
      this.#sourceRows.set(sourceKey, delta.record);
      this.#sourceToGroup.set(sourceKey, newGroupKey);

      let members = this.#groupMembers.get(newGroupKey);
      if (!members) {
        members = new Set();
        this.#groupMembers.set(newGroupKey, members);
      }
      members.add(sourceKey);

      this.#recomputeGroup(newGroupKey, evaluator);
    }

    // Recompute old group if it still has members and is different from new
    if (oldGroupKey !== undefined) {
      const oldMembers = this.#groupMembers.get(oldGroupKey);
      if (oldMembers && oldMembers.size > 0) {
        const newGroupKey = newPassesFilter ? this.#computeGroupKey(newRow) : undefined;
        if (newGroupKey !== oldGroupKey) {
          this.#recomputeGroup(oldGroupKey, evaluator);
        }
      }
    }

    return true;
  }

  // ── Helpers ───────────────────────────────────────────────────────────

  #computeGroupKey(row: JoinedRow): string {
    return this.#groupByFields
      .map((f) => {
        const dotIdx = f.indexOf('.');
        if (dotIdx <= 0) return JSON.stringify(undefined);
        const alias = f.slice(0, dotIdx);
        const field = f.slice(dotIdx + 1);
        return JSON.stringify(row[alias]?.[field]);
      })
      .join('\0');
  }

  #recomputeGroup(groupKey: string, evaluator: ExpressionEvaluator): void {
    const members = this.#groupMembers.get(groupKey);
    if (!members || members.size === 0) return;

    const aliases = [this.#alias];

    // Build JoinedRow[] for the group
    const groupRows: JoinedRow[] = [];
    for (const sourceKey of members) {
      const record = this.#sourceRows.get(sourceKey);
      if (record) {
        groupRows.push({ [this.#alias]: record });
      }
    }

    if (groupRows.length === 0) return;

    // Build group context matching view-compiler's buildGroupContext
    const representative = groupRows[0]!;
    const record: Record<string, unknown> = {};
    for (const alias of aliases) {
      const data = representative[alias];
      if (data) record[alias] = data;
    }

    const group = groupRows.map((row) => {
      const flat: Record<string, unknown> = {};
      for (const alias of aliases) {
        const aliasRecord = row[alias];
        if (aliasRecord) {
          for (const [field, value] of Object.entries(aliasRecord)) {
            flat[`${alias}.${field}`] = value;
          }
        }
      }
      return flat;
    });

    const ctx: EvalContext = { record, vars: { $group: group } };

    const output: Record<string, unknown> = {};
    for (const [outputField, spec] of Object.entries(this.#definition.select)) {
      if (typeof spec === 'string' && !spec.startsWith('$')) {
        // Plain alias.field reference — resolve from representative
        const dotIdx = spec.indexOf('.');
        if (dotIdx > 0) {
          const alias = spec.slice(0, dotIdx);
          const field = spec.slice(dotIdx + 1);
          output[outputField] = representative[alias]?.[field];
        } else {
          output[outputField] = undefined;
        }
      } else {
        output[outputField] = evaluator.evaluate(spec as Expression, ctx);
      }
    }

    this.#groupResults.set(groupKey, output);
  }
}
