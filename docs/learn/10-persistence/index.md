# Part 10: Persistence

Save and restore logic definitions across process restarts. Instead of re-defining computed fields, views, and constraints every time your application starts, plug in a `StorageAdapter` and let the Logic layer handle it automatically.

| Chapter | Description |
|---------|-------------|
| [10.1 Saving Definitions](./01-saving-definitions.md) | `persistence` option, automatic save/delete on define/drop, key prefixes |
| [10.2 Restore on Start](./02-restore-on-start.md) | Loading order, error handling, and restart recovery |

---

Back to [Learning Path](../index.md) | Next part: [Architecture](../11-architecture/index.md)
