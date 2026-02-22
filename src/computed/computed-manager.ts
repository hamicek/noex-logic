import type {
  Store,
  BucketInsertedEvent,
  BucketUpdatedEvent,
  StoreRecord,
} from '@hamicek/noex-store';
import type { ExpressionEvaluator } from '../expr/evaluator.js';
import type { EvalContext } from '../expr/types.js';
import { validateExpression } from '../expr/validator.js';
import type { ComputedFieldDefinition, ComputedFieldsConfig } from './types.js';
import { topologicalSort } from './dependency-graph.js';

/**
 * Manages computed fields on store buckets.
 *
 * Computed fields are automatically recalculated when their source
 * dependencies change. Inter-computed dependencies are resolved via
 * topological ordering.
 *
 * Infinite loop prevention: computed updates only modify computed field
 * values, so source dependency change checks naturally prevent
 * re-triggering.
 */
export class ComputedManager {
  readonly #store: Store;
  readonly #evaluator: ExpressionEvaluator;
  readonly #configs = new Map<string, ComputedFieldsConfig>();
  /** Topologically sorted computed fields per bucket. */
  readonly #sortedFields = new Map<
    string,
    ReadonlyArray<readonly [string, ComputedFieldDefinition]>
  >();
  /** Source (non-computed) dependency fields per bucket. */
  readonly #sourceFields = new Map<string, ReadonlySet<string>>();
  /** Event unsubscribe functions per bucket. */
  readonly #bucketUnsubs = new Map<
    string,
    ReadonlyArray<() => Promise<void>>
  >();
  /** In-flight recomputation promises for settle(). */
  readonly #inflight: Promise<void>[] = [];

  constructor(store: Store, evaluator: ExpressionEvaluator) {
    this.#store = store;
    this.#evaluator = evaluator;
  }

  /**
   * Define computed fields for a bucket.
   *
   * Validates expressions, checks for dependency cycles, subscribes to
   * bucket events, and recomputes existing records.
   */
  async define(config: ComputedFieldsConfig): Promise<void> {
    const { bucket, fields } = config;

    if (this.#configs.has(bucket)) {
      throw new Error(
        `Computed fields already defined for bucket "${bucket}"`,
      );
    }

    // Validate all expressions
    for (const [name, def] of Object.entries(fields)) {
      const result = validateExpression(def.expr);
      if (!result.valid) {
        throw new Error(
          `Invalid expression for computed field "${name}": ${result.errors.join('; ')}`,
        );
      }

      // Every referenced field must be declared in depends
      for (const field of result.referencedFields) {
        if (!def.depends.includes(field)) {
          throw new Error(
            `Computed field "${name}" references "$${field}" but does not declare it in depends`,
          );
        }
      }
    }

    // Topological sort — throws CyclicDependencyError on cycles
    const sortOrder = topologicalSort(fields);
    const sorted = sortOrder.map(
      (name) => [name, fields[name]!] as const,
    );

    // Collect source fields (non-computed dependencies)
    const computedNames = new Set(Object.keys(fields));
    const sourceFields = new Set<string>();
    for (const def of Object.values(fields)) {
      for (const dep of def.depends) {
        if (!computedNames.has(dep)) {
          sourceFields.add(dep);
        }
      }
    }

    this.#configs.set(bucket, config);
    this.#sortedFields.set(bucket, sorted);
    this.#sourceFields.set(bucket, sourceFields);

    // Subscribe to bucket events
    const unsubInserted = await this.#store.on<BucketInsertedEvent>(
      `bucket.${bucket}.inserted`,
      (event) => {
        this.#handleInserted(event);
      },
    );
    const unsubUpdated = await this.#store.on<BucketUpdatedEvent>(
      `bucket.${bucket}.updated`,
      (event) => {
        this.#handleUpdated(event);
      },
    );

    this.#bucketUnsubs.set(bucket, [unsubInserted, unsubUpdated]);

    // Recompute existing records
    if (this.#store.hasBucket(bucket)) {
      await this.#recomputeAll(bucket);
    }
  }

  /**
   * Remove computed fields for a bucket.
   * Event listeners are detached; existing computed values remain on records.
   */
  drop(bucket: string): boolean {
    if (!this.#configs.has(bucket)) {
      return false;
    }

    this.#configs.delete(bucket);
    this.#sortedFields.delete(bucket);
    this.#sourceFields.delete(bucket);

    const unsubs = this.#bucketUnsubs.get(bucket);
    if (unsubs) {
      this.#bucketUnsubs.delete(bucket);
      for (const unsub of unsubs) {
        void unsub();
      }
    }

    return true;
  }

  /** List all computed field configurations. */
  list(): ComputedFieldsConfig[] {
    return [...this.#configs.values()];
  }

  /** Get computed field configuration for a bucket. */
  get(bucket: string): ComputedFieldsConfig | undefined {
    return this.#configs.get(bucket);
  }

  /**
   * Wait for all pending recomputations to complete.
   * Essential in tests to ensure computed values have been written.
   */
  async settle(): Promise<void> {
    await this.#store.settle();
    while (this.#inflight.length > 0) {
      await Promise.all([...this.#inflight]);
      await this.#store.settle();
    }
  }

  /** Clean up all listeners and state. */
  async destroy(): Promise<void> {
    for (const unsubs of this.#bucketUnsubs.values()) {
      for (const unsub of unsubs) {
        await unsub();
      }
    }
    this.#bucketUnsubs.clear();
    this.#configs.clear();
    this.#sortedFields.clear();
    this.#sourceFields.clear();
    this.#inflight.length = 0;
  }

  // ── Event handlers ─────────────────────────────────────────────

  #handleInserted(event: BucketInsertedEvent): void {
    if (!this.#sortedFields.has(event.bucket)) return;
    this.#enqueue(event.bucket, event.key, event.record);
  }

  #handleUpdated(event: BucketUpdatedEvent): void {
    const sourceFields = this.#sourceFields.get(event.bucket);
    if (!sourceFields) return;

    // Only recompute if at least one source dependency changed
    let anyChanged = false;
    for (const field of sourceFields) {
      if (
        !valuesEqual(
          resolveField(event.oldRecord, field),
          resolveField(event.newRecord, field),
        )
      ) {
        anyChanged = true;
        break;
      }
    }

    if (!anyChanged) return;

    this.#enqueue(event.bucket, event.key, event.newRecord);
  }

  // ── Recomputation ──────────────────────────────────────────────

  #enqueue(
    bucket: string,
    recordKey: unknown,
    record: StoreRecord,
  ): void {
    const p = this.#recompute(bucket, recordKey, record).catch(() => {
      /* best-effort — swallow errors from individual recomputations */
    });
    this.#inflight.push(p);
    void p.finally(() => {
      const idx = this.#inflight.indexOf(p);
      if (idx >= 0) this.#inflight.splice(idx, 1);
    });
  }

  async #recompute(
    bucket: string,
    recordKey: unknown,
    record: StoreRecord,
  ): Promise<void> {
    const sorted = this.#sortedFields.get(bucket);
    if (!sorted || sorted.length === 0) return;

    const virtualRecord: Record<string, unknown> = { ...record };
    const computedValues: Record<string, unknown> = {};

    for (const [fieldName, def] of sorted) {
      const ctx: EvalContext = { record: virtualRecord };
      const value = this.#evaluator.evaluate(def.expr, ctx);
      computedValues[fieldName] = value;
      virtualRecord[fieldName] = value;
    }

    await this.#store.bucket(bucket).update(recordKey, computedValues);
  }

  async #recomputeAll(bucket: string): Promise<void> {
    const bucketDef = this.#store.getBucketSchema(bucket);
    if (!bucketDef) return;

    const records = await this.#store.bucket(bucket).all();
    for (const record of records) {
      const recordKey = (record as Record<string, unknown>)[bucketDef.key];
      await this.#recompute(bucket, recordKey, record);
    }
  }
}

// ── Utility functions ──────────────────────────────────────────────

/** Resolve a potentially dot-path field from a record. */
function resolveField(
  record: Record<string, unknown>,
  path: string,
): unknown {
  const segments = path.split('.');
  let current: unknown = record;
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/** Value equality check — handles primitives, falls back to JSON for objects. */
function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) {
    return false;
  }
  if (typeof a !== typeof b) return false;
  if (typeof a === 'number' && Number.isNaN(a) && Number.isNaN(b as number)) {
    return true;
  }
  if (typeof a === 'object') {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}
