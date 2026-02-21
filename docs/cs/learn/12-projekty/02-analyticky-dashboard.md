# Projekt: Analytický dashboard

Vybudujte analytický dashboard v reálném čase, který sleduje uživatelské události, počítá metriky relací a zobrazuje živé agregace — to vše poháněno reaktivními pohledy a groupBy.

## Co budete budovat

- **Buckety:** `events`, `users`, `sessions`
- **Pohledy:** `activeUsers`, `eventsByType`, `dailyStats`, `userActivity`
- **Reaktivní odběry** pro živé aktualizace dashboardu
- **Agregace** s `$sum`, `$count`, `$avg`

## Datový model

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

## Krok 1: Nastavení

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

## Krok 2: Analytické pohledy

### Události podle typu

Seskupení všech událostí podle pole `type` pro zjištění, které události se vyskytují nejčastěji:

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

### Denní statistiky

Seskupení relací podle dne pro zobrazení denních vzorů využití:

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

### Aktivita uživatelů

Spojení relací s uživateli pro zobrazení aktivity per uživatel:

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

### Relace Pro uživatelů

Filtrování pro zobrazení pouze relací uživatelů na tarifu "pro":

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

## Krok 3: Živý dashboard

```typescript
  // Odběr všech pohledů dashboardu
  logic.subscribeView('eventsByType', (data) => {
    console.log('[Události podle typu]', data);
  });

  logic.subscribeView('dailyStats', (data) => {
    console.log('[Denní statistiky]', data);
  });

  logic.subscribeView('proUserSessions', (data) => {
    console.log(`[Pro relace] ${data.length} relace/í`);
  });
```

## Krok 4: Naplnění dat a sledování aktualizací

```typescript
  const users = store.bucket('users');
  const sessions = store.bucket('sessions');
  const events = store.bucket('events');

  // Přidání uživatelů
  await users.insert({ id: 'u1', name: 'Alice', plan: 'pro', signedUpAt: '2024-01-15' });
  await users.insert({ id: 'u2', name: 'Bob', plan: 'free', signedUpAt: '2024-02-01' });
  await users.insert({ id: 'u3', name: 'Charlie', plan: 'pro', signedUpAt: '2024-02-10' });
  await logic.settle();

  // Přidání relací
  await sessions.insert({ id: 's1', userId: 'u1', startedAt: '2024-03-01', duration: 120 });
  await sessions.insert({ id: 's2', userId: 'u2', startedAt: '2024-03-01', duration: 45 });
  await sessions.insert({ id: 's3', userId: 'u1', startedAt: '2024-03-02', duration: 200 });
  await sessions.insert({ id: 's4', userId: 'u3', startedAt: '2024-03-02', duration: 90 });
  await logic.settle();

  // → [Denní statistiky] [
  //     { day: '2024-03-01', sessionCount: 2, avgDuration: 82.5, totalDuration: 165 },
  //     { day: '2024-03-02', sessionCount: 2, avgDuration: 145, totalDuration: 290 }
  //   ]
  // → [Pro relace] 3 relace/í  (Alice: 2 + Charlie: 1)

  // Přidání událostí
  await events.insert({ id: 'e1', sessionId: 's1', type: 'page_view', timestamp: '2024-03-01T10:00' });
  await events.insert({ id: 'e2', sessionId: 's1', type: 'click', timestamp: '2024-03-01T10:01' });
  await events.insert({ id: 'e3', sessionId: 's2', type: 'page_view', timestamp: '2024-03-01T11:00' });
  await events.insert({ id: 'e4', sessionId: 's3', type: 'page_view', timestamp: '2024-03-02T09:00' });
  await events.insert({ id: 'e5', sessionId: 's3', type: 'purchase', timestamp: '2024-03-02T09:15' });
  await logic.settle();

  // → [Události podle typu] [
  //     { type: 'page_view', count: 3 },
  //     { type: 'click', count: 1 },
  //     { type: 'purchase', count: 1 }
  //   ]

  // Přímé dotazování pohledů
  console.log('\n--- Snímek dashboardu ---');
  console.log('Události podle typu:', logic.queryView('eventsByType'));
  console.log('Denní statistiky:', logic.queryView('dailyStats'));
  console.log('Pro relace:', logic.queryView('proUserSessions'));
```

## Krok 5: Aktualizace v reálném čase

```typescript
  // Nová relace přijde — dashboard se automaticky aktualizuje
  console.log('\n--- Nová relace od Alice ---');
  await sessions.insert({ id: 's5', userId: 'u1', startedAt: '2024-03-02', duration: 60 });
  await logic.settle();

  // dailyStats pro '2024-03-02' nyní ukazuje:
  //   sessionCount: 3, avgDuration: 116.67, totalDuration: 350
  console.log('Aktualizované denní statistiky:', logic.queryView('dailyStats'));

  // Uživatel přejde na tarif pro — proUserSessions se aktualizuje
  console.log('\n--- Bob přechází na tarif pro ---');
  await users.update('u2', { id: 'u2', name: 'Bob', plan: 'pro', signedUpAt: '2024-02-01' });
  await logic.settle();

  // Bobova relace se nyní objeví v proUserSessions
  console.log('Pro relace:', logic.queryView('proUserSessions'));

  await logic.destroy();
  await store.stop();
}

main();
```

## Strategie pohledů v tomto projektu

| Pohled | Zdroje | GroupBy | Strategie |
|--------|--------|---------|-----------|
| `eventsByType` | 1 (events) | Ano | incremental-aggregate |
| `dailyStats` | 1 (sessions) | Ano | incremental-aggregate |
| `userActivity` | 2 (sessions + users) | Ne | incremental-join |
| `proUserSessions` | 2 (sessions + users) | Ne | incremental-join |

Všechny pohledy používají inkrementální strategie — žádné `full` přepočty nejsou potřeba, protože neexistují reference pohled-na-pohled ani agregace přes více zdrojů.

## Cvičení

Přidejte pohled `topEventDays`, který zobrazí top 3 dny podle počtu událostí. Měl by:

1. Seskupit události podle `timestamp` (pro jednoduchost použijte pouze datovou část — předpokládejte, že časová razítka jsou ve formátu `'2024-03-01'`)
2. Spočítat události za den
3. Seřadit podle počtu sestupně
4. Omezit na 3 výsledky

<details>
<summary>Řešení</summary>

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

**Klíčové body:**

- `groupBy` na poli timestamp seskupí události podle dne (za předpokladu konzistentního formátu data)
- `orderBy` s `direction: 'desc'` řadí nejvyšší počty na začátek
- `limit: 3` omezí výstup na top 3 dny
- Strategie: `incremental-aggregate` (jeden zdroj s groupBy)

</details>

## Shrnutí

- **Pohledy s groupBy** jsou přirozené pro analytiku — jeden pohled na dimenzi metriky
- **Pohledy s joiny** kombinují metadata uživatelů s daty relací/událostí pro bohatší reporty
- **Reaktivní odběry** pohání živé dashboardy — přihlaste se jednou, dostávejte automatické aktualizace
- Strategie **incremental-aggregate** efektivně přepočítává pouze dotčené skupiny
- Strategie **incremental-join** zpracovává joiny uživatel-relace s minimální režií
- Kombinujte `orderBy` + `limit` pro dotazy typu "top N"

---

Další: [Sklad s pravidly](./03-sklad-s-pravidly.md)
