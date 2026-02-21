# Single-Source Views

The simplest derived views work with a single bucket. You choose which records to include, which fields to show, and optionally rename them. This chapter covers the mechanics: aliases, field selection, plain references vs. expressions in `select`, and practical patterns for single-source views.

## What You'll Learn

- How aliases work in `from` and why they exist
- How `select` maps output fields to source data
- The difference between plain references and expressions in `select`
- How to rename and reshape output records
- Common patterns for single-source views

## Aliases

Every bucket in `from` gets an **alias** — a short name you choose:

```typescript
from: { o: 'orders' }
//       ^     ^
//     alias  bucket name
```

The alias is used everywhere in the view definition to reference fields:

```typescript
{
  from: { o: 'orders' },
  where: { 'o.status': 'shipped' },    // alias.field
  select: {
    orderId: 'o.id',                    // alias.field
    customer: 'o.customerName',         // alias.field
    total: 'o.total',                   // alias.field
  },
}
```

### Why Aliases?

For single-source views, aliases might seem like unnecessary ceremony. But they serve a purpose:

1. **Consistency** — the same `alias.field` format works for single-source and multi-source views
2. **Disambiguation** — when joining multiple buckets, aliases distinguish which bucket a field comes from
3. **Brevity** — you can use short aliases like `o`, `c`, `p` instead of full bucket names

You can use any string as an alias. Common conventions:

| Bucket | Typical Alias |
|--------|---------------|
| `orders` | `o` |
| `customers` | `c` |
| `products` | `p` |
| `invoices` | `i` |

## Select: Plain References

The `select` field maps output field names to source values. The simplest form is a **plain reference** — a string in `alias.field` format (without a `$` prefix):

```typescript
select: {
  orderId: 'o.id',           // output field 'orderId' ← source field o.id
  customer: 'o.customerName', // output field 'customer' ← source field o.customerName
  amount: 'o.total',          // output field 'amount' ← source field o.total
}
```

Plain references just copy the value from the source record to the output. You can rename fields by using a different output field name:

```typescript
// Source record: { id: 'o1', customerName: 'Alice', total: 350 }
// Output record: { orderId: 'o1', customer: 'Alice', amount: 350 }
```

### Select All Fields You Need

Unlike SQL's `SELECT *`, you must explicitly list every output field. Only fields in `select` appear in the results:

```typescript
// Source has: id, customer, status, total, createdAt, note
// View only shows id and total:
select: {
  id: 'o.id',
  total: 'o.total',
}
// Output: { id: 'o1', total: 350 }  — no customer, status, createdAt, or note
```

## Select: Expressions

For computed output fields, use an **expression** instead of a plain reference. Any value starting with `$` or any object is treated as an expression:

```typescript
select: {
  // Plain reference (no $) — just copies the value
  name: 'o.name',

  // Field reference starting with $ — evaluated as expression
  price: '$o.price',

  // Expression object — evaluated by the expression evaluator
  priceWithTax: { $multiply: ['$o.price', 1.21] },

  // String concatenation
  label: { $concat: ['Order #', '$o.id', ': ', '$o.customerName'] },
}
```

The distinction:

| Select value | Type | Behavior |
|-------------|------|----------|
| `'o.price'` | Plain reference | Copies `record.price` from alias `o` |
| `'$o.price'` | Expression (field ref) | Evaluates `$o.price` as expression — same result, but goes through the evaluator |
| `{ $multiply: ['$o.price', 1.21] }` | Expression (operator) | Computes `price * 1.21` |

For simple field copying, prefer plain references — they're faster. Use expressions when you need computation.

### Expression Context

Inside expressions, field references use the `$alias.field` format:

```typescript
// Context for expressions in a single-source view:
// {
//   record: {
//     o: { id: 'o1', price: 100, qty: 5 }
//   }
// }

select: {
  lineTotal: { $multiply: ['$o.price', '$o.qty'] },
  //                        ^^^^^^^^^   ^^^^^^^
  //                        $alias.field format
}
```

## Renaming and Reshaping

Views are a natural way to **reshape** your data for specific use cases:

```typescript
// Internal record structure (detailed, with many fields)
// { id: 'o1', customerName: 'Alice Smith', customerEmail: 'alice@example.com',
//   status: 'shipped', total: 350.50, taxAmount: 73.61, createdAt: '2024-01-15', ... }

// Public API view (clean, minimal)
await logic.defineView({
  name: 'publicOrders',
  from: { o: 'orders' },
  select: {
    id: 'o.id',
    customer: 'o.customerName',     // renamed
    total: 'o.total',
    status: 'o.status',
  },
});

// Admin view (includes tax details)
await logic.defineView({
  name: 'adminOrders',
  from: { o: 'orders' },
  select: {
    id: 'o.id',
    customer: 'o.customerName',
    email: 'o.customerEmail',
    total: 'o.total',
    tax: 'o.taxAmount',
    net: { $subtract: ['$o.total', '$o.taxAmount'] },  // computed
    date: 'o.createdAt',
  },
});
```

Same source bucket, different shapes for different consumers.

## Complete Example: Product Views

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'single-source-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      category: { type: 'string', required: true },
      price:    { type: 'number', required: true },
      cost:     { type: 'number', required: true },
      inStock:  { type: 'boolean', required: true },
    },
  });

  const products = store.bucket('products');
  await products.insert({ id: 'p1', name: 'Laptop',  category: 'electronics', price: 1200, cost: 800, inStock: true });
  await products.insert({ id: 'p2', name: 'Mouse',   category: 'electronics', price: 30,   cost: 10,  inStock: true });
  await products.insert({ id: 'p3', name: 'Desk',    category: 'furniture',   price: 450,  cost: 250, inStock: false });
  await products.insert({ id: 'p4', name: 'Monitor', category: 'electronics', price: 600,  cost: 350, inStock: true });
  await products.insert({ id: 'p5', name: 'Chair',   category: 'furniture',   price: 300,  cost: 150, inStock: true });

  // View 1: Catalog view — just name and price for available products
  await logic.defineView({
    name: 'catalog',
    from: { p: 'products' },
    where: { 'p.inStock': true },
    select: {
      name: 'p.name',
      price: 'p.price',
    },
    orderBy: [{ field: 'price', direction: 'asc' }],
  });

  // View 2: Margin analysis — includes computed profit margin
  await logic.defineView({
    name: 'marginAnalysis',
    from: { p: 'products' },
    select: {
      name: 'p.name',
      price: 'p.price',
      cost: 'p.cost',
      profit: { $subtract: ['$p.price', '$p.cost'] },
      marginPercent: {
        $round: [
          { $multiply: [
            { $divide: [{ $subtract: ['$p.price', '$p.cost'] }, '$p.price'] },
            100,
          ]},
          1,
        ],
      },
    },
    orderBy: [{ field: 'marginPercent', direction: 'desc' }],
  });

  console.log('Catalog (available products):');
  for (const item of logic.queryView('catalog')) {
    console.log(`  ${(item as any).name}: $${(item as any).price}`);
  }
  // Catalog (available products):
  //   Mouse: $30
  //   Chair: $300
  //   Monitor: $600
  //   Laptop: $1200

  console.log('\nMargin Analysis:');
  for (const item of logic.queryView('marginAnalysis')) {
    const i = item as any;
    console.log(`  ${i.name}: profit $${i.profit} (${i.marginPercent}%)`);
  }
  // Margin Analysis:
  //   Mouse: profit $20 (66.7%)
  //   Laptop: profit $400 (33.3%)
  //   Chair: profit $150 (50%)
  //   Desk: profit $200 (44.4%)
  //   Monitor: profit $250 (41.7%)

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

You have an `employees` bucket with fields: `id`, `name`, `department`, `salary`, and `startDate`. Create a view called `payroll` that:

1. Shows all employees
2. Outputs `name`, `department`, `salary`, and a computed field `monthlyPay` (salary / 12, rounded to 2 decimals)
3. Sorts by `monthlyPay` descending

Write the `defineView()` call.

<details>
<summary>Solution</summary>

```typescript
await logic.defineView({
  name: 'payroll',
  from: { e: 'employees' },
  select: {
    name: 'e.name',
    department: 'e.department',
    salary: 'e.salary',
    monthlyPay: { $round: [{ $divide: ['$e.salary', 12] }, 2] },
  },
  orderBy: [{ field: 'monthlyPay', direction: 'desc' }],
});
```

**Key points:**

- No `where` needed — all employees are included
- `monthlyPay` uses an expression: `$round[$divide[$e.salary, 12], 2]`
- `orderBy` uses the output field name `monthlyPay`
- For an employee with salary 72000, `monthlyPay` would be 6000

</details>

## Summary

- **Aliases** in `from` give bucket sources short names — used as `alias.field` throughout the definition
- **Plain references** in `select` (like `'o.id'`) copy a value directly from the source record
- **Expressions** in `select` (like `{ $multiply: ['$o.price', 1.21] }`) are evaluated by the expression evaluator, using `$alias.field` format for field references
- Views only include fields listed in `select` — there's no "select all"
- Use views to **reshape** data for different consumers — same bucket, different output structures
- `orderBy` references **output** field names (from `select`), not source field names

## API Reference

- [Derived Views](../../reference/derived-views.md) — `defineView()`, `DerivedViewDefinition`

---

Next: [Filtering and Selecting](./03-filtering-and-selecting.md)
