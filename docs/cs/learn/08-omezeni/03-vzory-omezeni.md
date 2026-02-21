# Vzory omezení

Teď, když víte, jak fungují omezení záznamů a skupinová omezení, pojďme se podívat na praktické vzory, které budete používat v reálných aplikacích. Tato kapitola shromažďuje ověřené recepty pro běžné validační scénáře.

## Co se naučíte

- Vzory pro validaci rozsahů a hranic
- Omezení na způsob výčtů pro stavová pole
- Validace napříč poli v rámci jednoho záznamu
- Kombinace omezení s vypočítanými položkami
- Sestavení kompletní validační vrstvy pro aplikaci

## Omezení rozsahu

Zajistěte, aby hodnota spadala do povolených mezí:

```typescript
// Cena mezi 0.01 a 999999
await logic.defineConstraint({
  name: 'price_range',
  on: 'products',
  expr: {
    $and: [
      { $gte: ['$price', 0.01] },
      { $lte: ['$price', 999999] },
    ],
  },
  message: 'Price must be between 0.01 and 999999',
});

// Procento slevy 0–100
await logic.defineConstraint({
  name: 'valid_discount',
  on: 'products',
  expr: {
    $and: [
      { $gte: ['$discount', 0] },
      { $lte: ['$discount', 100] },
    ],
  },
  message: 'Discount must be between 0 and 100',
});
```

## Výčtová omezení

Omezte pole na množinu povolených hodnot:

```typescript
await logic.defineConstraint({
  name: 'valid_status',
  on: 'orders',
  expr: {
    $in: ['$status', ['draft', 'pending', 'paid', 'shipped', 'cancelled']],
  },
  message: 'Status must be one of: draft, pending, paid, shipped, cancelled',
});
```

## Validace napříč poli

Porovnání dvou polí v rámci jednoho záznamu:

```typescript
// Datum konce musí být po datu začátku
await logic.defineConstraint({
  name: 'valid_date_range',
  on: 'events',
  expr: { $gt: ['$endDate', '$startDate'] },
  message: 'End date must be after start date',
});

// Zvýhodněná cena musí být nižší než původní cena
await logic.defineConstraint({
  name: 'discount_less_than_original',
  on: 'products',
  expr: { $lt: ['$discountedPrice', '$price'] },
  message: 'Discounted price must be less than the original price',
});
```

## Podmíněná omezení

Použijte `$cond` nebo `$or` pro podmíněná omezení:

```typescript
// Pokud je stav 'shipped', číslo zásilky je povinné (neprázdné)
await logic.defineConstraint({
  name: 'tracking_required_when_shipped',
  on: 'orders',
  expr: {
    $or: [
      { $ne: ['$status', 'shipped'] },        // není shipped → přeskočit
      { $ne: ['$trackingNumber', ''] },        // shipped → musí mít tracking
    ],
  },
  message: 'Shipped orders must have a tracking number',
});
```

Vzor je: `$or: [NOT_CONDITION, REQUIRED_CHECK]` — pokud podmínka neplatí, první větev projde a omezení uspěje.

## Validace vypočítaných položek

Omezení mohou validovat vypočítané položky. Protože vypočítané položky doplní vrstva Logic dříve, než zavoláte validate, omezení vidí vypočítanou hodnotu:

```typescript
// Definice vypočítané položky
await logic.defineComputed('order_items', {
  totalPrice: {
    depends: ['qty', 'unitPrice'],
    expr: { $multiply: ['$qty', '$unitPrice'] },
  },
});

// Omezení vypočítané hodnoty
await logic.defineConstraint({
  name: 'max_line_total',
  on: 'order_items',
  expr: { $lte: ['$totalPrice', 100000] },
  message: 'Single line item cannot exceed 100,000',
});
```

Pracovní postup:

1. Vložte záznam s `qty` a `unitPrice`
2. Vypočítaná položka doplní `totalPrice`
3. Po `settle()` validujte záznam s vypočítanou hodnotou
4. Pokud `totalPrice > 100000`, omezení ho zamítne

## Vzory pro specifické operace

### Validace pouze při insertu

Některá pravidla platí jen pro nové záznamy:

```typescript
// Nové objednávky musí začínat jako 'draft'
await logic.defineConstraint({
  name: 'initial_draft',
  on: 'orders',
  expr: { $eq: ['$status', 'draft'] },
  message: 'New orders must start as draft',
  operations: ['insert'],
});
```

### Zabránění smazání

Zabraňte smazání důležitých záznamů:

```typescript
// Nelze mazat zaplacené faktury
await logic.defineConstraint({
  name: 'no_delete_paid',
  on: 'invoices',
  expr: { $ne: ['$status', 'paid'] },
  message: 'Cannot delete paid invoices',
  operations: ['delete'],
});
```

## Kompletní příklad: Validační vrstva e-shopu

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic, ConstraintViolationError } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'constraint-patterns-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      price:    { type: 'number', required: true },
      stock:    { type: 'number', required: true },
      category: { type: 'string', required: true },
    },
  });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:         { type: 'string', required: true },
      customerId: { type: 'string', required: true },
      status:     { type: 'string', required: true },
      total:      { type: 'number', required: true },
    },
  });

  // ── Omezení produktů ──────────────────────────────────────

  await logic.defineConstraint({
    name: 'positive_price',
    on: 'products',
    expr: { $gt: ['$price', 0] },
    message: 'Price must be positive',
  });

  await logic.defineConstraint({
    name: 'non_negative_stock',
    on: 'products',
    expr: { $gte: ['$stock', 0] },
    message: 'Stock cannot be negative',
  });

  await logic.defineConstraint({
    name: 'valid_category',
    on: 'products',
    expr: {
      $in: ['$category', ['electronics', 'clothing', 'food', 'other']],
    },
    message: 'Invalid product category',
  });

  // ── Omezení objednávek ────────────────────────────────────

  await logic.defineConstraint({
    name: 'valid_order_status',
    on: 'orders',
    expr: {
      $in: ['$status', ['draft', 'pending', 'paid', 'shipped', 'cancelled']],
    },
    message: 'Invalid order status',
  });

  await logic.defineConstraint({
    name: 'positive_order_total',
    on: 'orders',
    expr: { $gt: ['$total', 0] },
    message: 'Order total must be positive',
  });

  await logic.defineConstraint({
    name: 'initial_draft_status',
    on: 'orders',
    expr: { $eq: ['$status', 'draft'] },
    message: 'New orders must start as draft',
    operations: ['insert'],
  });

  await logic.defineConstraint({
    name: 'max_orders_per_customer',
    on: 'orders',
    scope: 'group',
    groupBy: 'customerId',
    expr: { $lte: [{ $count: '*' }, 10] },
    message: 'A customer can have at most 10 orders',
  });

  // ── Pomocná funkce pro validaci ───────────────────────────

  async function validateAndInsert(
    bucket: string,
    record: Record<string, unknown>,
  ) {
    try {
      logic.validateRecord(bucket, record, 'insert');
      await logic.validateGroup(bucket, record, 'insert');
      await store.bucket(bucket).insert(record);
      console.log(`✓ Inserted into ${bucket}: ${record.id}`);
    } catch (err) {
      if (err instanceof ConstraintViolationError) {
        console.log(`✗ Rejected [${err.constraintName}]: ${err.message}`);
      }
    }
  }

  // Test produktů
  await validateAndInsert('products', {
    id: 'p1', name: 'Laptop', price: 999, stock: 50, category: 'electronics',
  });
  // → ✓ Inserted

  await validateAndInsert('products', {
    id: 'p2', name: 'Free Item', price: 0, stock: 10, category: 'other',
  });
  // → ✗ Rejected [positive_price]: Price must be positive

  await validateAndInsert('products', {
    id: 'p3', name: 'Mystery', price: 10, stock: 5, category: 'mystery',
  });
  // → ✗ Rejected [valid_category]: Invalid product category

  // Test objednávek
  await validateAndInsert('orders', {
    id: 'o1', customerId: 'c1', status: 'draft', total: 999,
  });
  // → ✓ Inserted

  await validateAndInsert('orders', {
    id: 'o2', customerId: 'c1', status: 'paid', total: 500,
  });
  // → ✗ Rejected [initial_draft_status]: New orders must start as draft

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Navrhněte validační vrstvu pro bucket `reservations` s poli: `id`, `roomId`, `guestName`, `checkIn` (number, timestamp), `checkOut` (number, timestamp), `guests` (number). Definujte omezení pro:

1. **`valid_guest_count`** — počet hostů musí být mezi 1 a 4
2. **`valid_date_range`** — checkOut musí být po checkIn
3. **`max_reservations_per_room`** — maximálně 10 rezervací na pokoj (skupinové omezení na `roomId`)

<details>
<summary>Řešení</summary>

```typescript
await logic.defineConstraint({
  name: 'valid_guest_count',
  on: 'reservations',
  expr: {
    $and: [
      { $gte: ['$guests', 1] },
      { $lte: ['$guests', 4] },
    ],
  },
  message: 'Guest count must be between 1 and 4',
});

await logic.defineConstraint({
  name: 'valid_date_range',
  on: 'reservations',
  expr: { $gt: ['$checkOut', '$checkIn'] },
  message: 'Check-out must be after check-in',
});

await logic.defineConstraint({
  name: 'max_reservations_per_room',
  on: 'reservations',
  scope: 'group',
  groupBy: 'roomId',
  expr: { $lte: [{ $count: '*' }, 10] },
  message: 'A room can have at most 10 reservations',
});

// Pomocná funkce pro validaci
async function validateReservation(record: Record<string, unknown>) {
  logic.validateRecord('reservations', record, 'insert');
  await logic.validateGroup('reservations', record, 'insert');
}
```

**Klíčové body:**

- Rozsah: `$and` s `$gte` a `$lte`
- Napříč poli: `$gt` porovnávající dvě reference na pole
- Skupina: `scope: 'group'` + `groupBy` + `{ $count: '*' }`
- Vždy volejte jak `validateRecord()` (sync), tak `validateGroup()` (async)

</details>

## Shrnutí

- **Omezení rozsahu**: `$and` + `$gte`/`$lte` pro min/max hranice
- **Výčtová omezení**: `$in` pro omezení hodnot na povolenou množinu
- **Validace napříč poli**: porovnání dvou referencí `$field` pomocí srovnávacích operátorů
- **Podmíněná omezení**: vzor `$or: [NOT_CONDITION, CHECK]` pro „pokud X pak Y"
- **Validace vypočítaných položek**: omezení mohou kontrolovat vypočítané hodnoty po `settle()`
- **Specifická pro operaci**: použijte `operations` pro omezení, kdy se omezení aplikují (pouze insert, zabránění smazání)
- **Kombinujte omezení na úrovni záznamu a skupiny** pro komplexní validaci

## API Reference

- [Constraints](../../reference/constraints.md) — `ConstraintDefinition`, `ConstraintViolationError`
- [Operators](../../reference/operators.md) — Srovnávací, logické a agregátní operátory

---

Další: [Reaktivní pohledy](../09-reaktivita/01-reaktivni-pohledy.md)
