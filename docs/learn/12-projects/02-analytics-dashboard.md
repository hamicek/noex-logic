# Project: Analytics Dashboard

Build a real-time analytics dashboard that tracks user events, computes session metrics, and displays live aggregations — all powered by reactive views and groupBy.

## What You'll Build

- **Buckets:** `events`, `users`, `sessions`
- **Views:** `activeUsers`, `eventsByType`, `dailyStats`, `userActivity`
- **Reactive subscriptions** for live dashboard updates
- **Aggregations** with `$sum`, `$count`, `$avg`

## Data Model

```text
  users                     sessions                   events
  ┌───────────────┐         ┌───────────────┐          ┌───────────────┐
  │ id            │         │ id            │          │ id            │
  │ name          │         │ userId        │          │ sessionId     │
  │ plan          │         │ startedAt     │          │ type          │
  │ signedUpAt    │         │ duration      │          │ timestamp     │
  └───────────────┘         └───────────────┘          │ payload       │
                                                       └───────────────┘
```

## Step 1: Setup

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'analytics' });
  const logic = await Logic.start({ store });

  await store.defineBucket('users', {
    key: 'id',
    schema: {
      id:         { type: 'string', required: true },
      name:       { type: 'string', required: true },
      plan:       { type: 'string', required: true },
      signedUpAt: { type: 'string', required: true },
    },
  });

  await store.defineBucket('sessions', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      userId:    { type: 'string', required: true },
      startedAt: { type: 'string', required: true },
      duration:  { type: 'number', required: true },
    },
  });

  await store.defineBucket('events', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      sessionId: { type: 'string', required: true },
      type:      { type: 'string', required: true },
      timestamp: { type: 'string', required: true },
    },
  });
```

## Step 2: Analytics Views

### Events by Type

Group all events by their `type` field to see which events occur most:

```typescript
  await logic.defineView({
    name: 'eventsByType',
    from: { e: 'events' },
    groupBy: 'e.type',
    select: {
      type:  'e.type',
      count: { $count: '*' },
    },
    reactive: true,
  });
```

### Daily Stats

Group sessions by day to see daily usage patterns:

```typescript
  await logic.defineView({
    name: 'dailyStats',
    from: { s: 'sessions' },
    groupBy: 's.startedAt',
    select: {
      day:            's.startedAt',
      sessionCount:   { $count: '*' },
      avgDuration:    { $avg: 's.duration' },
      totalDuration:  { $sum: 's.duration' },
    },
    reactive: true,
  });
```

### User Activity

Join sessions with users to see per-user activity:

```typescript
  await logic.defineView({
    name: 'userActivity',
    from: { s: 'sessions', u: 'users' },
    join: { 's.userId': 'u.id' },
    select: {
      userId:    'u.id',
      userName:  'u.name',
      plan:      'u.plan',
      sessionId: 's.id',
      startedAt: 's.startedAt',
      duration:  's.duration',
    },
    reactive: true,
  });
```

### Pro User Sessions

Filter to show only sessions from users on the "pro" plan:

```typescript
  await logic.defineView({
    name: 'proUserSessions',
    from: { s: 'sessions', u: 'users' },
    join: { 's.userId': 'u.id' },
    where: { 'u.plan': 'pro' },
    select: {
      userName:  'u.name',
      startedAt: 's.startedAt',
      duration:  's.duration',
    },
    reactive: true,
  });
```

## Step 3: Live Dashboard

```typescript
  // Subscribe to all dashboard views
  logic.subscribeView('eventsByType', (data) => {
    console.log('[Events by type]', data);
  });

  logic.subscribeView('dailyStats', (data) => {
    console.log('[Daily stats]', data);
  });

  logic.subscribeView('proUserSessions', (data) => {
    console.log(`[Pro sessions] ${data.length} session(s)`);
  });
```

## Step 4: Seed Data and Watch Updates

```typescript
  const users = store.bucket('users');
  const sessions = store.bucket('sessions');
  const events = store.bucket('events');

  // Add users
  await users.insert({ id: 'u1', name: 'Alice', plan: 'pro', signedUpAt: '2024-01-15' });
  await users.insert({ id: 'u2', name: 'Bob', plan: 'free', signedUpAt: '2024-02-01' });
  await users.insert({ id: 'u3', name: 'Charlie', plan: 'pro', signedUpAt: '2024-02-10' });
  await logic.settle();

  // Add sessions
  await sessions.insert({ id: 's1', userId: 'u1', startedAt: '2024-03-01', duration: 120 });
  await sessions.insert({ id: 's2', userId: 'u2', startedAt: '2024-03-01', duration: 45 });
  await sessions.insert({ id: 's3', userId: 'u1', startedAt: '2024-03-02', duration: 200 });
  await sessions.insert({ id: 's4', userId: 'u3', startedAt: '2024-03-02', duration: 90 });
  await logic.settle();

  // → [Daily stats] [
  //     { day: '2024-03-01', sessionCount: 2, avgDuration: 82.5, totalDuration: 165 },
  //     { day: '2024-03-02', sessionCount: 2, avgDuration: 145, totalDuration: 290 }
  //   ]
  // → [Pro sessions] 3 session(s)  (Alice: 2 + Charlie: 1)

  // Add events
  await events.insert({ id: 'e1', sessionId: 's1', type: 'page_view', timestamp: '2024-03-01T10:00' });
  await events.insert({ id: 'e2', sessionId: 's1', type: 'click', timestamp: '2024-03-01T10:01' });
  await events.insert({ id: 'e3', sessionId: 's2', type: 'page_view', timestamp: '2024-03-01T11:00' });
  await events.insert({ id: 'e4', sessionId: 's3', type: 'page_view', timestamp: '2024-03-02T09:00' });
  await events.insert({ id: 'e5', sessionId: 's3', type: 'purchase', timestamp: '2024-03-02T09:15' });
  await logic.settle();

  // → [Events by type] [
  //     { type: 'page_view', count: 3 },
  //     { type: 'click', count: 1 },
  //     { type: 'purchase', count: 1 }
  //   ]

  // Query the views directly
  console.log('\n--- Dashboard Snapshot ---');
  console.log('Events by type:', logic.queryView('eventsByType'));
  console.log('Daily stats:', logic.queryView('dailyStats'));
  console.log('Pro sessions:', logic.queryView('proUserSessions'));
```

## Step 5: Real-Time Update

```typescript
  // New session arrives — dashboard updates automatically
  console.log('\n--- New session from Alice ---');
  await sessions.insert({ id: 's5', userId: 'u1', startedAt: '2024-03-02', duration: 60 });
  await logic.settle();

  // dailyStats for '2024-03-02' now shows:
  //   sessionCount: 3, avgDuration: 116.67, totalDuration: 350
  console.log('Updated daily stats:', logic.queryView('dailyStats'));

  // User upgrades to pro — proUserSessions updates
  console.log('\n--- Bob upgrades to pro ---');
  await users.update('u2', { id: 'u2', name: 'Bob', plan: 'pro', signedUpAt: '2024-02-01' });
  await logic.settle();

  // Bob's session now appears in proUserSessions
  console.log('Pro sessions:', logic.queryView('proUserSessions'));

  await logic.destroy();
  await store.stop();
}

main();
```

## View Strategies in This Project

| View | Sources | GroupBy | Strategy |
|------|---------|---------|----------|
| `eventsByType` | 1 (events) | Yes | incremental-aggregate |
| `dailyStats` | 1 (sessions) | Yes | incremental-aggregate |
| `userActivity` | 2 (sessions + users) | No | incremental-join |
| `proUserSessions` | 2 (sessions + users) | No | incremental-join |

All views use incremental strategies — no `full` recomputes needed because there are no view-to-view references and no multi-source aggregations.

## Exercise

Add a view `topEventDays` that shows the top 3 days by event count. It should:

1. Group events by `timestamp` (use just the date part for simplicity — assume timestamps are like `'2024-03-01'`)
2. Count events per day
3. Sort by count descending
4. Limit to 3 results

<details>
<summary>Solution</summary>

```typescript
await logic.defineView({
  name: 'topEventDays',
  from: { e: 'events' },
  groupBy: 'e.timestamp',
  select: {
    day:        'e.timestamp',
    eventCount: { $count: '*' },
  },
  orderBy: [{ field: 'eventCount', direction: 'desc' }],
  limit: 3,
  reactive: true,
});
```

**Key points:**

- `groupBy` on the timestamp field groups events by day (assuming consistent date format)
- `orderBy` with `direction: 'desc'` sorts highest counts first
- `limit: 3` caps the output to the top 3 days
- Strategy: `incremental-aggregate` (single source with groupBy)

</details>

## Summary

- **GroupBy views** are natural for analytics — one view per metric dimension
- **Join views** combine user metadata with session/event data for richer reports
- **Reactive subscriptions** power live dashboards — subscribe once, get automatic updates
- **incremental-aggregate** strategy efficiently recomputes only affected groups
- **incremental-join** strategy handles user-session joins with minimal overhead
- Combine `orderBy` + `limit` for "top N" queries

---

Next: [Inventory with Rules](./03-inventory-with-rules.md)
