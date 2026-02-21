import type { DerivedViewDefinition } from './types.js';

export type ViewStrategy =
  | 'full'
  | 'incremental-simple'
  | 'incremental-join'
  | 'incremental-aggregate';

/**
 * Select the optimal materialization strategy for a view definition.
 *
 * - Single source, no groupBy, no view refs → incremental-simple
 * - Multiple sources, no groupBy, no view refs → incremental-join
 * - Everything else → full recompute (incremental-aggregate is a future phase)
 */
export function selectStrategy(def: DerivedViewDefinition): ViewStrategy {
  const sources = Object.keys(def.from).length;
  const hasGroupBy = def.groupBy != null;
  const hasViewRef = Object.values(def.from).some((s) => s.startsWith('@'));

  if (hasViewRef) return 'full';
  if (hasGroupBy) return 'full';
  if (sources > 1) return 'incremental-join';

  return 'incremental-simple';
}
