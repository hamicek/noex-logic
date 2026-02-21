import type { StorageAdapter, PersistedState } from '@hamicek/noex';
import type { ComputedFieldsConfig } from './computed/types.js';
import type { DerivedViewDefinition } from './views/types.js';
import type { ConstraintDefinition } from './constraints/types.js';

const PREFIX_COMPUTED = 'logic:computed:';
const PREFIX_VIEW = 'logic:view:';
const PREFIX_CONSTRAINT = 'logic:constraint:';

const PERSISTENCE_SERVER_ID = 'noex-logic';
const SCHEMA_VERSION = 1;

/**
 * Handles persistence of logic definitions (computed fields, views, constraints)
 * via a pluggable StorageAdapter.
 */
export class LogicPersistence {
  readonly #adapter: StorageAdapter;

  constructor(adapter: StorageAdapter) {
    this.#adapter = adapter;
  }

  // ── Computed Fields ──────────────────────────────────────────────

  async saveComputed(config: ComputedFieldsConfig): Promise<void> {
    await this.#save(`${PREFIX_COMPUTED}${config.bucket}`, config);
  }

  async deleteComputed(bucket: string): Promise<boolean> {
    return this.#adapter.delete(`${PREFIX_COMPUTED}${bucket}`);
  }

  async loadAllComputed(): Promise<ComputedFieldsConfig[]> {
    const keys = await this.#adapter.listKeys(PREFIX_COMPUTED);
    const results: ComputedFieldsConfig[] = [];
    for (const key of keys) {
      const data = await this.#adapter.load<ComputedFieldsConfig>(key);
      if (data) results.push(data.state);
    }
    return results;
  }

  // ── Derived Views ────────────────────────────────────────────────

  async saveView(definition: DerivedViewDefinition): Promise<void> {
    await this.#save(`${PREFIX_VIEW}${definition.name}`, definition);
  }

  async deleteView(name: string): Promise<boolean> {
    return this.#adapter.delete(`${PREFIX_VIEW}${name}`);
  }

  async loadAllViews(): Promise<DerivedViewDefinition[]> {
    const keys = await this.#adapter.listKeys(PREFIX_VIEW);
    const results: DerivedViewDefinition[] = [];
    for (const key of keys) {
      const data = await this.#adapter.load<DerivedViewDefinition>(key);
      if (data) results.push(data.state);
    }
    return results;
  }

  // ── Constraints ──────────────────────────────────────────────────

  async saveConstraint(definition: ConstraintDefinition): Promise<void> {
    await this.#save(`${PREFIX_CONSTRAINT}${definition.name}`, definition);
  }

  async deleteConstraint(name: string): Promise<boolean> {
    return this.#adapter.delete(`${PREFIX_CONSTRAINT}${name}`);
  }

  async loadAllConstraints(): Promise<ConstraintDefinition[]> {
    const keys = await this.#adapter.listKeys(PREFIX_CONSTRAINT);
    const results: ConstraintDefinition[] = [];
    for (const key of keys) {
      const data = await this.#adapter.load<ConstraintDefinition>(key);
      if (data) results.push(data.state);
    }
    return results;
  }

  // ── Private ──────────────────────────────────────────────────────

  async #save(key: string, state: unknown): Promise<void> {
    const persisted: PersistedState<unknown> = {
      state,
      metadata: {
        persistedAt: Date.now(),
        serverId: PERSISTENCE_SERVER_ID,
        schemaVersion: SCHEMA_VERSION,
      },
    };
    await this.#adapter.save(key, persisted);
  }
}
