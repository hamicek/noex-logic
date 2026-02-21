/** Error thrown when a cycle is detected in computed field dependencies. */
export class CyclicDependencyError extends Error {
  readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    super(
      `Cyclic dependency detected among computed fields: ${fields.join(', ')}`,
    );
    this.name = 'CyclicDependencyError';
    this.fields = fields;
  }
}

/**
 * Topologically sort computed fields based on inter-dependencies.
 *
 * If field A depends on computed field B, B appears before A in the result.
 * Source field dependencies (fields not present in the map) are ignored.
 *
 * Uses Kahn's algorithm.
 *
 * @returns Field names in computation order
 * @throws CyclicDependencyError if a dependency cycle exists
 */
export function topologicalSort(
  fields: Readonly<Record<string, { readonly depends: readonly string[] }>>,
): string[] {
  const names = Object.keys(fields);
  const computedSet = new Set(names);

  // In-degree: how many computed fields each field depends on
  const inDegree = new Map<string, number>();
  // Adjacency: field → fields that depend on it
  const dependents = new Map<string, string[]>();

  for (const name of names) {
    inDegree.set(name, 0);
    dependents.set(name, []);
  }

  for (const [name, def] of Object.entries(fields)) {
    for (const dep of def.depends) {
      if (computedSet.has(dep)) {
        inDegree.set(name, (inDegree.get(name) ?? 0) + 1);
        dependents.get(dep)!.push(name);
      }
    }
  }

  // Kahn's algorithm
  const queue: string[] = [];
  for (const [name, degree] of inDegree) {
    if (degree === 0) queue.push(name);
  }

  const sorted: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    sorted.push(current);
    for (const dependent of dependents.get(current) ?? []) {
      const newDegree = (inDegree.get(dependent) ?? 1) - 1;
      inDegree.set(dependent, newDegree);
      if (newDegree === 0) queue.push(dependent);
    }
  }

  if (sorted.length !== names.length) {
    const remaining = names.filter((n) => !sorted.includes(n));
    throw new CyclicDependencyError(remaining);
  }

  return sorted;
}
