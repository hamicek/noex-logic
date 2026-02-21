import type { BucketEvent, Store } from '@hamicek/noex-store';
import type { ExpressionEvaluator } from '../expr/index.js';
import type {
  DerivedViewDefinition,
  DerivedViewExplanation,
  DerivedViewInfo,
  ViewDelta,
} from './types.js';
import { selectStrategy } from './incremental-strategy.js';
import { compileView } from './view-compiler.js';
import { AggregateViewState } from './aggregate-state.js';
import { JoinIndex } from './join-index.js';
import { JoinViewState } from './join-view-state.js';
import { ViewMaterializer } from './view-materializer.js';
import { SimpleViewState } from './view-state.js';

/** Sentinel value indicating a condition is not a simple equality check. */
const NOT_SIMPLE: unique symbol = Symbol('NOT_SIMPLE');

/**
 * Extracts the expected value from a simple equality condition.
 * Returns NOT_SIMPLE for complex conditions ($gt, $or, object operators, etc.).
 */
function extractSimpleEquality(condition: unknown): unknown {
  // null or primitive → direct equality
  if (condition === null || typeof condition !== 'object') return condition;

  const ops = condition as Record<string, unknown>;
  const keys = Object.keys(ops);

  // { $eq: value } → simple equality
  if (keys.length === 1 && keys[0] === '$eq') return ops['$eq'];

  // Any other object condition → not simple
  return NOT_SIMPLE;
}

/**
 * Manages derived views — cross-bucket queries with joins, filters, and aggregations.
 *
 * Supports reactive views that automatically re-compute when source data changes,
 * view-to-view references, and subscriber notifications.
 */
export class ViewManager {
  readonly #store: Store;
  readonly #evaluator: ExpressionEvaluator;
  readonly #materializers = new Map<string, ViewMaterializer>();
  readonly #eventUnsubs = new Map<string, ReadonlyArray<() => Promise<void>>>();
  readonly #inflight: Promise<void>[] = [];
  #nextSubId = 1;

  constructor(store: Store, evaluator: ExpressionEvaluator) {
    this.#store = store;
    this.#evaluator = evaluator;
  }

  /**
   * Define a new derived view.
   *
   * Validates the definition, compiles the view, executes initial materialization,
   * and sets up reactive subscriptions if requested.
   */
  async define(definition: DerivedViewDefinition): Promise<void> {
    if (this.#materializers.has(definition.name)) {
      throw new ViewError(`View "${definition.name}" already exists`);
    }

    this.#checkCycles(definition);
    this.#validateDefinition(definition);

    const strategy = selectStrategy(definition);
    const compiledFn = compileView(definition);

    let viewState: SimpleViewState | undefined;
    let joinState: JoinViewState | undefined;
    let aggregateState: AggregateViewState | undefined;

    if (strategy === 'incremental-simple') {
      const alias = Object.keys(definition.from)[0]!;
      const bucket = definition.from[alias]!;
      const keyField = this.#store.getBucketSchema(bucket)?.key ?? 'id';
      viewState = new SimpleViewState(alias, keyField);
    } else if (strategy === 'incremental-join') {
      joinState = this.#createJoinState(definition);
    } else if (strategy === 'incremental-aggregate') {
      const alias = Object.keys(definition.from)[0]!;
      const bucket = definition.from[alias]!;
      const keyField = this.#store.getBucketSchema(bucket)?.key ?? 'id';
      const groupByFields = definition.groupBy
        ? typeof definition.groupBy === 'string'
          ? [definition.groupBy]
          : [...definition.groupBy]
        : [];
      aggregateState = new AggregateViewState(alias, keyField, groupByFields, definition);
    }

    const materializer = new ViewMaterializer(definition, compiledFn, viewState, joinState, aggregateState);
    this.#materializers.set(definition.name, materializer);

    try {
      const sources = await this.#fetchSources(definition);
      materializer.execute(sources, this.#evaluator);

      if (viewState) {
        materializer.populateIndex(
          sources[viewState.alias] ?? [],
          this.#evaluator,
        );
      } else if (joinState) {
        materializer.populateJoinIndex(sources, this.#evaluator);
      } else if (aggregateState) {
        materializer.populateAggregateIndex(
          sources[aggregateState.alias] ?? [],
          this.#evaluator,
        );
      }
    } catch (err) {
      this.#materializers.delete(definition.name);
      throw err;
    }

    if (definition.reactive) {
      await this.#setupReactivity(definition.name);
    }
  }

  /** Remove a derived view and clean up its subscriptions. */
  drop(name: string): boolean {
    const materializer = this.#materializers.get(name);
    if (!materializer) return false;

    materializer.destroy();
    this.#materializers.delete(name);

    // Tear down event subscriptions
    void this.#teardownReactivity(name);

    return true;
  }

  /** Get the current materialized results of a view. */
  query(name: string): Record<string, unknown>[] {
    const materializer = this.#materializers.get(name);
    if (!materializer) throw new ViewError(`View "${name}" not found`);
    return [...materializer.results];
  }

  /** Subscribe to result changes. Returns a sync unsubscribe function. */
  subscribe(
    name: string,
    callback: (data: Record<string, unknown>[]) => void,
  ): () => void {
    const materializer = this.#materializers.get(name);
    if (!materializer) throw new ViewError(`View "${name}" not found`);

    const id = String(this.#nextSubId++);
    materializer.subscribe(id, callback);
    return () => {
      materializer.unsubscribe(id);
    };
  }

  /** Get a structural explanation of how a view derives its data. */
  explain(name: string): DerivedViewExplanation {
    const materializer = this.#materializers.get(name);
    if (!materializer) throw new ViewError(`View "${name}" not found`);

    const def = materializer.definition;
    const dependencies = Object.values(def.from)
      .filter((s) => s.startsWith('@'))
      .map((s) => s.slice(1));

    const groupBy = def.groupBy
      ? typeof def.groupBy === 'string'
        ? [def.groupBy]
        : [...def.groupBy]
      : [];

    return {
      name: def.name,
      sources: { ...def.from },
      joins: { ...(def.join ?? {}) },
      filters: { ...(def.where ?? {}) },
      groupBy,
      select: { ...def.select },
      dependencies,
    };
  }

  /** List all defined views with summary info. */
  list(): DerivedViewInfo[] {
    return [...this.#materializers.entries()].map(([name, mat]) => ({
      name,
      from: { ...mat.definition.from },
      reactive: mat.definition.reactive ?? false,
      resultCount: mat.results.length,
    }));
  }

  /** Get a specific view definition. */
  get(name: string): DerivedViewDefinition | undefined {
    return this.#materializers.get(name)?.definition;
  }

  /** Wait for all in-flight reactive refreshes to complete. */
  async settle(): Promise<void> {
    await this.#store.settle();
    while (this.#inflight.length > 0) {
      await Promise.all([...this.#inflight]);
      await this.#store.settle();
    }
  }

  /** Destroy all views and clean up. */
  async destroy(): Promise<void> {
    for (const name of [...this.#materializers.keys()]) {
      await this.#teardownReactivity(name);
    }
    for (const materializer of this.#materializers.values()) {
      materializer.destroy();
    }
    this.#materializers.clear();
  }

  // ── Private ─────────────────────────────────────────────────────────────

  async #fetchSources(
    definition: DerivedViewDefinition,
  ): Promise<Record<string, Record<string, unknown>[]>> {
    const sources: Record<string, Record<string, unknown>[]> = {};

    for (const [alias, source] of Object.entries(definition.from)) {
      if (source.startsWith('@')) {
        const viewName = source.slice(1);
        const viewResults = this.#materializers.get(viewName)?.results;
        if (!viewResults) {
          throw new ViewError(
            `Referenced view "${viewName}" not found or not yet materialized`,
          );
        }
        sources[alias] = [...viewResults] as Record<string, unknown>[];
      } else {
        if (!this.#store.hasBucket(source)) {
          sources[alias] = [];
          continue;
        }
        sources[alias] = (await this.#store
          .bucket(source)
          .all()) as Record<string, unknown>[];
      }
    }

    return sources;
  }

  async #setupReactivity(viewName: string): Promise<void> {
    const materializer = this.#materializers.get(viewName);
    if (!materializer) return;

    const unsubs: (() => Promise<void>)[] = [];
    const buckets = new Set<string>();

    for (const source of Object.values(materializer.definition.from)) {
      if (!source.startsWith('@')) {
        buckets.add(source);
      }
    }

    for (const bucket of buckets) {
      const unsub = await this.#store.on<BucketEvent>(
        `bucket.${bucket}.*`,
        (event) => {
          this.#enqueueRefresh(viewName, event, bucket);
        },
      );
      unsubs.push(unsub);
    }

    this.#eventUnsubs.set(viewName, unsubs);
  }

  async #teardownReactivity(name: string): Promise<void> {
    const unsubs = this.#eventUnsubs.get(name);
    if (!unsubs) return;

    for (const unsub of unsubs) {
      await unsub();
    }
    this.#eventUnsubs.delete(name);
  }

  #enqueueRefresh(
    viewName: string,
    event?: BucketEvent,
    bucket?: string,
  ): void {
    if (event && bucket) {
      const materializer = this.#materializers.get(viewName);
      if (!materializer) return;

      const deltas = this.#buildDeltas(materializer.definition, event, bucket);
      if (deltas.length === 0) return;

      const allIrrelevant = deltas.every(
        (d) => !this.#isDeltaRelevant(materializer.definition, d),
      );
      if (allIrrelevant) return;

      // Try incremental path for simple, join, or aggregate views
      if (materializer.viewState || materializer.joinState || materializer.aggregateState) {
        const relevantDeltas = deltas.filter((d) =>
          this.#isDeltaRelevant(materializer.definition, d),
        );
        let allHandled = true;
        for (const delta of relevantDeltas) {
          if (!materializer.applyDelta(delta, this.#evaluator)) {
            allHandled = false;
            break;
          }
        }
        if (allHandled) {
          this.#cascadeToDependents(viewName);
          return;
        }
      }
    }

    const p = this.#refreshView(viewName).catch(() => {});
    this.#inflight.push(p);
    void p.finally(() => {
      const idx = this.#inflight.indexOf(p);
      if (idx >= 0) this.#inflight.splice(idx, 1);
    });
  }

  #buildDeltas(
    definition: DerivedViewDefinition,
    event: BucketEvent,
    bucket: string,
  ): ViewDelta[] {
    const deltas: ViewDelta[] = [];

    for (const [alias, source] of Object.entries(definition.from)) {
      if (source !== bucket) continue;

      const base = {
        type: event.type,
        bucket: event.bucket,
        alias,
        key: event.key,
      } as const;

      if (event.type === 'updated') {
        deltas.push({
          ...base,
          record: event.newRecord as Record<string, unknown>,
          oldRecord: event.oldRecord as Record<string, unknown>,
        });
      } else {
        deltas.push({
          ...base,
          record: event.record as Record<string, unknown>,
        });
      }
    }

    return deltas;
  }

  #isDeltaRelevant(
    definition: DerivedViewDefinition,
    delta: ViewDelta,
  ): boolean {
    const where = definition.where;
    if (!where) return true;

    for (const [key, condition] of Object.entries(where)) {
      // $or / $and at top level → can't reason statically, always relevant
      if (key.startsWith('$')) return true;

      const dotIdx = key.indexOf('.');
      if (dotIdx <= 0) continue;
      const alias = key.slice(0, dotIdx);
      const field = key.slice(dotIdx + 1);

      // Only check conditions targeting the delta's alias
      if (alias !== delta.alias) continue;

      const expected = extractSimpleEquality(condition);
      if (expected === NOT_SIMPLE) return true;

      if (delta.type === 'updated') {
        const oldMatches = delta.oldRecord?.[field] === expected;
        const newMatches = delta.record[field] === expected;
        if (!oldMatches && !newMatches) return false;
      } else {
        if (delta.record[field] !== expected) return false;
      }
    }

    return true;
  }

  async #refreshView(viewName: string): Promise<void> {
    const materializer = this.#materializers.get(viewName);
    if (!materializer) return;

    const sources = await this.#fetchSources(materializer.definition);
    materializer.execute(sources, this.#evaluator);

    // Rebuild index for incremental views after full recompute
    if (materializer.viewState) {
      materializer.populateIndex(
        sources[materializer.viewState.alias] ?? [],
        this.#evaluator,
      );
    } else if (materializer.joinState) {
      materializer.populateJoinIndex(sources, this.#evaluator);
    } else if (materializer.aggregateState) {
      materializer.populateAggregateIndex(
        sources[materializer.aggregateState.alias] ?? [],
        this.#evaluator,
      );
    }

    // Cascade to views that reference this one
    for (const [depName, depMat] of this.#materializers) {
      if (depName === viewName) continue;
      const refs = Object.values(depMat.definition.from);
      if (refs.includes(`@${viewName}`)) {
        await this.#refreshView(depName);
      }
    }
  }

  #cascadeToDependents(viewName: string): void {
    for (const [depName, depMat] of this.#materializers) {
      if (depName === viewName) continue;
      if (Object.values(depMat.definition.from).includes(`@${viewName}`)) {
        this.#enqueueRefresh(depName);
      }
    }
  }

  #createJoinState(definition: DerivedViewDefinition): JoinViewState {
    const indexes = new Map<string, JoinIndex>();
    const joinEntries = Object.entries(definition.join ?? {});

    for (const [alias, source] of Object.entries(definition.from)) {
      const keyField = this.#store.getBucketSchema(source)?.key ?? 'id';

      // Find the first join condition mentioning this alias to determine the join field
      let joinField = keyField; // fallback for cross join
      for (const [left, right] of joinEntries) {
        const [leftAlias, leftField] = left.split('.') as [string, string];
        const [rightAlias, rightField] = right.split('.') as [string, string];
        if (leftAlias === alias) {
          joinField = leftField;
          break;
        }
        if (rightAlias === alias) {
          joinField = rightField;
          break;
        }
      }

      indexes.set(alias, new JoinIndex(alias, joinField, keyField));
    }

    return new JoinViewState(definition, indexes);
  }

  #validateDefinition(definition: DerivedViewDefinition): void {
    const aliases = new Set(Object.keys(definition.from));

    if (aliases.size === 0) {
      throw new ViewError('View must have at least one source in "from"');
    }

    // Validate join references
    if (definition.join) {
      for (const [left, right] of Object.entries(definition.join)) {
        const leftAlias = left.split('.')[0]!;
        const rightAlias = right.split('.')[0]!;
        if (!aliases.has(leftAlias)) {
          throw new ViewError(
            `Join references unknown alias "${leftAlias}"`,
          );
        }
        if (!aliases.has(rightAlias)) {
          throw new ViewError(
            `Join references unknown alias "${rightAlias}"`,
          );
        }
      }
    }

    // Validate view references exist
    for (const source of Object.values(definition.from)) {
      if (source.startsWith('@')) {
        const viewName = source.slice(1);
        if (!this.#materializers.has(viewName)) {
          throw new ViewError(`Referenced view "${viewName}" not found`);
        }
      }
    }
  }

  #checkCycles(newDef: DerivedViewDefinition): void {
    // Build dependency graph
    const deps = new Map<string, string[]>();
    for (const [name, mat] of this.#materializers) {
      const viewDeps = Object.values(mat.definition.from)
        .filter((s) => s.startsWith('@'))
        .map((s) => s.slice(1));
      deps.set(name, viewDeps);
    }

    const newDeps = Object.values(newDef.from)
      .filter((s) => s.startsWith('@'))
      .map((s) => s.slice(1));
    deps.set(newDef.name, newDeps);

    // DFS cycle detection
    const visited = new Set<string>();
    const inStack = new Set<string>();

    const hasCycle = (node: string): boolean => {
      if (inStack.has(node)) return true;
      if (visited.has(node)) return false;
      visited.add(node);
      inStack.add(node);
      for (const dep of deps.get(node) ?? []) {
        if (hasCycle(dep)) return true;
      }
      inStack.delete(node);
      return false;
    };

    if (hasCycle(newDef.name)) {
      throw new CyclicViewDependencyError(newDef.name);
    }
  }
}

export class ViewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ViewError';
  }
}

export class CyclicViewDependencyError extends Error {
  readonly viewName: string;

  constructor(viewName: string) {
    super(`Cyclic dependency detected involving view "${viewName}"`);
    this.name = 'CyclicViewDependencyError';
    this.viewName = viewName;
  }
}
