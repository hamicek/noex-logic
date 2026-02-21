import type { Store } from '@hamicek/noex-store';
import type { StorageAdapter } from '@hamicek/noex';

export interface LogicConfig {
  /** Store instance — required dependency. */
  readonly store: Store;
  /** Optional storage adapter for persisting logic definitions across restarts. */
  readonly persistence?: StorageAdapter;
}
