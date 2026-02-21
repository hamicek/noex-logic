import type { EvalContext, Expression, ExpressionEvaluator } from '../expr/index.js';
import type { DerivedViewDefinition } from './types.js';

/** A joined row maps each alias to its source record. */
type JoinedRow = Readonly<Record<string, Record<string, unknown>>>;

/** A join condition normalized so "existing" refers to already-joined aliases. */
interface NormalizedJoinCondition {
  readonly existingAlias: string;
  readonly existingField: string;
  readonly newAlias: string;
  readonly newField: string;
}

/** Compiled function that transforms source data into view results. */
export type CompiledViewFn = (
  sources: Readonly<Record<string, readonly Record<string, unknown>[]>>,
  evaluator: ExpressionEvaluator,
) => Record<string, unknown>[];

export class ViewCompilationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ViewCompilationError';
  }
}

/**
 * Compiles a view definition into an executable function.
 *
 * The compiled function performs: join → filter → groupBy → select → orderBy → limit.
 * All data transformation is synchronous — the caller is responsible for fetching source data.
 */
export function compileView(definition: DerivedViewDefinition): CompiledViewFn {
  const aliases = Object.keys(definition.from);
  if (aliases.length === 0) {
    throw new ViewCompilationError('View must have at least one source in "from"');
  }

  const joinConditions = parseJoinConditions(definition.join);
  const groupByFields = normalizeGroupBy(definition.groupBy);

  return (sources, evaluator) => {
    // 1. Start with first alias
    const firstAlias = aliases[0]!;
    let joined: JoinedRow[] = (sources[firstAlias] ?? []).map(
      (record) => ({ [firstAlias]: record }),
    );

    // 2. Join remaining aliases
    for (let i = 1; i < aliases.length; i++) {
      const alias = aliases[i]!;
      const records = sources[alias] ?? [];
      const conditions = findConditionsForAlias(
        joinConditions,
        alias,
        aliases.slice(0, i),
      );

      joined =
        conditions.length === 0
          ? crossJoin(joined, records, alias)
          : hashJoin(joined, records, alias, conditions);
    }

    // 3. Filter
    if (definition.where && Object.keys(definition.where).length > 0) {
      joined = joined.filter((row) =>
        matchesViewFilter(row, definition.where!),
      );
    }

    // 4. GroupBy + Select or just Select
    let result: Record<string, unknown>[];
    if (groupByFields.length > 0) {
      result = groupAndSelect(
        joined,
        groupByFields,
        definition.select,
        evaluator,
        aliases,
      );
    } else {
      result = joined.map((row) =>
        selectFromRow(row, definition.select, evaluator, aliases),
      );
    }

    // 5. OrderBy
    if (definition.orderBy && definition.orderBy.length > 0) {
      result = applyOrderBy(result, definition.orderBy);
    }

    // 6. Limit
    if (definition.limit !== undefined && definition.limit >= 0) {
      result = result.slice(0, definition.limit);
    }

    return result;
  };
}

// ── Parsing ─────────────────────────────────────────────────────────────────

interface ParsedJoinCondition {
  readonly leftAlias: string;
  readonly leftField: string;
  readonly rightAlias: string;
  readonly rightField: string;
}

function splitAliasField(aliasedField: string): readonly [string, string] {
  const dotIdx = aliasedField.indexOf('.');
  if (dotIdx <= 0 || dotIdx === aliasedField.length - 1) {
    throw new ViewCompilationError(
      `Invalid aliased field reference: "${aliasedField}". Expected "alias.field" format.`,
    );
  }
  return [
    aliasedField.slice(0, dotIdx),
    aliasedField.slice(dotIdx + 1),
  ] as const;
}

function parseJoinConditions(
  join?: Record<string, string>,
): ParsedJoinCondition[] {
  if (!join) return [];
  return Object.entries(join).map(([left, right]) => {
    const [leftAlias, leftField] = splitAliasField(left);
    const [rightAlias, rightField] = splitAliasField(right);
    return { leftAlias, leftField, rightAlias, rightField };
  });
}

function findConditionsForAlias(
  conditions: ParsedJoinCondition[],
  newAlias: string,
  existingAliases: string[],
): NormalizedJoinCondition[] {
  const result: NormalizedJoinCondition[] = [];
  for (const cond of conditions) {
    if (
      cond.leftAlias === newAlias &&
      existingAliases.includes(cond.rightAlias)
    ) {
      result.push({
        existingAlias: cond.rightAlias,
        existingField: cond.rightField,
        newAlias: cond.leftAlias,
        newField: cond.leftField,
      });
    } else if (
      cond.rightAlias === newAlias &&
      existingAliases.includes(cond.leftAlias)
    ) {
      result.push({
        existingAlias: cond.leftAlias,
        existingField: cond.leftField,
        newAlias: cond.rightAlias,
        newField: cond.rightField,
      });
    }
  }
  return result;
}

function normalizeGroupBy(
  groupBy?: string | readonly string[],
): readonly string[] {
  if (!groupBy) return [];
  if (typeof groupBy === 'string') return [groupBy];
  return groupBy;
}

// ── Join ────────────────────────────────────────────────────────────────────

function crossJoin(
  left: JoinedRow[],
  rightRecords: readonly Record<string, unknown>[],
  rightAlias: string,
): JoinedRow[] {
  const result: JoinedRow[] = [];
  for (const existing of left) {
    for (const record of rightRecords) {
      result.push({ ...existing, [rightAlias]: record });
    }
  }
  return result;
}

function hashJoin(
  left: JoinedRow[],
  rightRecords: readonly Record<string, unknown>[],
  rightAlias: string,
  conditions: NormalizedJoinCondition[],
): JoinedRow[] {
  const primary = conditions[0]!;
  const remaining = conditions.slice(1);

  // Build hash index on the new alias's join field
  const index = new Map<unknown, Record<string, unknown>[]>();
  for (const record of rightRecords) {
    const key = record[primary.newField];
    let bucket = index.get(key);
    if (!bucket) {
      bucket = [];
      index.set(key, bucket);
    }
    bucket.push(record);
  }

  const result: JoinedRow[] = [];
  for (const existingRow of left) {
    const lookupValue =
      existingRow[primary.existingAlias]?.[primary.existingField];
    const candidates = index.get(lookupValue);
    if (!candidates) continue;

    for (const candidate of candidates) {
      if (
        remaining.every(
          (cond) =>
            existingRow[cond.existingAlias]?.[cond.existingField] ===
            candidate[cond.newField],
        )
      ) {
        result.push({ ...existingRow, [rightAlias]: candidate });
      }
    }
  }

  return result;
}

// ── Filter ──────────────────────────────────────────────────────────────────

function resolveAliasedValue(
  row: JoinedRow,
  aliasedField: string,
): unknown {
  const dotIdx = aliasedField.indexOf('.');
  if (dotIdx <= 0) return undefined;
  const alias = aliasedField.slice(0, dotIdx);
  const field = aliasedField.slice(dotIdx + 1);
  return row[alias]?.[field];
}

export function matchesViewFilter(
  row: JoinedRow,
  filter: Record<string, unknown>,
): boolean {
  for (const [key, value] of Object.entries(filter)) {
    if (key === '$or') {
      const conditions = value as Record<string, unknown>[];
      if (!conditions.some((cond) => matchesViewFilter(row, cond))) {
        return false;
      }
    } else if (key === '$and') {
      const conditions = value as Record<string, unknown>[];
      if (!conditions.every((cond) => matchesViewFilter(row, cond))) {
        return false;
      }
    } else {
      const fieldValue = resolveAliasedValue(row, key);
      if (!matchesFieldCondition(fieldValue, value)) return false;
    }
  }
  return true;
}

function matchesFieldCondition(
  fieldValue: unknown,
  condition: unknown,
): boolean {
  if (condition === null || typeof condition !== 'object') {
    return fieldValue === condition;
  }

  const ops = condition as Record<string, unknown>;
  const keys = Object.keys(ops);
  if (keys.length === 0 || !keys[0]!.startsWith('$')) {
    return fieldValue === condition;
  }

  for (const [op, opValue] of Object.entries(ops)) {
    switch (op) {
      case '$eq':
        if (fieldValue !== opValue) return false;
        break;
      case '$neq':
        if (fieldValue === opValue) return false;
        break;
      case '$gt':
        if (!(Number(fieldValue) > Number(opValue))) return false;
        break;
      case '$gte':
        if (!(Number(fieldValue) >= Number(opValue))) return false;
        break;
      case '$lt':
        if (!(Number(fieldValue) < Number(opValue))) return false;
        break;
      case '$lte':
        if (!(Number(fieldValue) <= Number(opValue))) return false;
        break;
      case '$in':
        if (!(opValue as unknown[]).includes(fieldValue)) return false;
        break;
      case '$nin':
        if ((opValue as unknown[]).includes(fieldValue)) return false;
        break;
      case '$exists': {
        const exists = fieldValue !== null && fieldValue !== undefined;
        if (opValue ? !exists : exists) return false;
        break;
      }
      case '$between': {
        const [min, max] = opValue as [number, number];
        const val = Number(fieldValue);
        if (val < min || val > max) return false;
        break;
      }
      case '$contains': {
        if (
          typeof fieldValue !== 'string' ||
          !fieldValue.toLowerCase().includes(String(opValue).toLowerCase())
        )
          return false;
        break;
      }
      case '$startsWith': {
        if (
          typeof fieldValue !== 'string' ||
          !fieldValue.startsWith(String(opValue))
        )
          return false;
        break;
      }
      case '$endsWith': {
        if (
          typeof fieldValue !== 'string' ||
          !fieldValue.endsWith(String(opValue))
        )
          return false;
        break;
      }
      default:
        return false;
    }
  }
  return true;
}

// ── Select ──────────────────────────────────────────────────────────────────

export function buildRowContext(row: JoinedRow, aliases: readonly string[]): EvalContext {
  const record: Record<string, unknown> = {};
  for (const alias of aliases) {
    const data = row[alias];
    if (data) record[alias] = data;
  }
  return { record };
}

export function selectFromRow(
  row: JoinedRow,
  select: Record<string, string | Expression>,
  evaluator: ExpressionEvaluator,
  aliases: readonly string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const ctx = buildRowContext(row, aliases);

  for (const [outputField, spec] of Object.entries(select)) {
    if (typeof spec === 'string' && !spec.startsWith('$')) {
      // Alias.field reference: 'i.number'
      result[outputField] = resolveAliasedValue(row, spec);
    } else {
      // Expression: { $multiply: ['$i.qty', '$i.price'] } or '$i.field'
      result[outputField] = evaluator.evaluate(spec as Expression, ctx);
    }
  }

  return result;
}

// ── GroupBy ──────────────────────────────────────────────────────────────────

function groupAndSelect(
  rows: JoinedRow[],
  groupByFields: readonly string[],
  select: Record<string, string | Expression>,
  evaluator: ExpressionEvaluator,
  aliases: readonly string[],
): Record<string, unknown>[] {
  // Group rows by the specified fields
  const groups = new Map<string, JoinedRow[]>();
  for (const row of rows) {
    const key = groupByFields
      .map((f) => JSON.stringify(resolveAliasedValue(row, f)))
      .join('\0');
    let group = groups.get(key);
    if (!group) {
      group = [];
      groups.set(key, group);
    }
    group.push(row);
  }

  const result: Record<string, unknown>[] = [];
  for (const groupRows of groups.values()) {
    const representative = groupRows[0]!;
    const ctx = buildGroupContext(representative, groupRows, aliases);

    const outputRecord: Record<string, unknown> = {};
    for (const [outputField, spec] of Object.entries(select)) {
      if (typeof spec === 'string' && !spec.startsWith('$')) {
        outputRecord[outputField] = resolveAliasedValue(representative, spec);
      } else {
        outputRecord[outputField] = evaluator.evaluate(spec as Expression, ctx);
      }
    }
    result.push(outputRecord);
  }

  return result;
}

function buildGroupContext(
  representative: JoinedRow,
  groupRows: JoinedRow[],
  aliases: readonly string[],
): EvalContext {
  // Nested record for non-aggregate field references ($alias.field)
  const record: Record<string, unknown> = {};
  for (const alias of aliases) {
    const data = representative[alias];
    if (data) record[alias] = data;
  }

  // Flat aliased records for aggregate operators ($sum: 'alias.field')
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

  return { record, vars: { $group: group } };
}

// ── OrderBy ─────────────────────────────────────────────────────────────────

export function applyOrderBy(
  rows: Record<string, unknown>[],
  orderBy: readonly { readonly field: string; readonly direction?: 'asc' | 'desc' }[],
): Record<string, unknown>[] {
  return [...rows].sort((a, b) => {
    for (const { field, direction = 'asc' } of orderBy) {
      const cmp = compareValues(a[field], b[field]);
      if (cmp !== 0) return direction === 'desc' ? -cmp : cmp;
    }
    return 0;
  });
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}
