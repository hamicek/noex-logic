# Filtering and Selecting

You've seen simple `where` conditions like `{ 'o.status': 'shipped' }`. But the view filter system supports much more: comparison operators, range checks, string matching, logical combinators, and more. This chapter covers the full `where` syntax, advanced `select` patterns, `orderBy`, and `limit`.

## What You'll Learn

- All `where` filter operators: equality, comparison, membership, string, and logical
- How to combine conditions with `$and` and `$or`
- Advanced `select` patterns with conditional expressions
- How `orderBy` sorts results (single and multi-field)
- How `limit` caps the result count

## Where Filters

The `where` field is an object where keys are `alias.field` names and values describe the condition. The simplest form is direct equality:

```typescript
where: { 'o.status': 'shipped' }   // o.status === 'shipped'
where: { 'o.active': true }        // o.active === true
where: { 'o.count': 0 }            // o.count === 0
```

For anything beyond equality, use operator objects.

## Filter Operators

### Comparison Operators

| Operator | Meaning | Example |
|----------|---------|---------|
| `$eq` | Equal | `{ $eq: 'shipped' }` |
| `$neq` | Not equal | `{ $neq: 'cancelled' }` |
| `$gt` | Greater than | `{ $gt: 100 }` |
| `$gte` | Greater than or equal | `{ $gte: 100 }` |
| `$lt` | Less than | `{ $lt: 50 }` |
| `$lte` | Less than or equal | `{ $lte: 50 }` |

```typescript
// Orders over $100
where: { 'o.total': { $gt: 100 } }

// Orders between $50 and $500 (inclusive)
where: {
  'o.total': { $gte: 50, $lte: 500 },
}
```

Multiple operators on the same field are combined with AND — `{ $gte: 50, $lte: 500 }` means the value must satisfy both conditions.

### Range Operator

| Operator | Meaning | Example |
|----------|---------|---------|
| `$between` | Value in range [min, max] | `{ $between: [50, 500] }` |

```typescript
// Equivalent to { $gte: 50, $lte: 500 }
where: { 'o.total': { $between: [50, 500] } }
```

### Membership Operators

| Operator | Meaning | Example |
|----------|---------|---------|
| `$in` | Value is in list | `{ $in: ['shipped', 'delivered'] }` |
| `$nin` | Value is NOT in list | `{ $nin: ['cancelled', 'returned'] }` |

```typescript
// Orders that are either shipped or delivered
where: { 'o.status': { $in: ['shipped', 'delivered'] } }

// Orders that are NOT cancelled or returned
where: { 'o.status': { $nin: ['cancelled', 'returned'] } }
```

### Existence Operator

| Operator | Meaning | Example |
|----------|---------|---------|
| `$exists` | Field exists (not null/undefined) | `{ $exists: true }` |

```typescript
// Orders that have a tracking number
where: { 'o.trackingNumber': { $exists: true } }

// Orders without a tracking number
where: { 'o.trackingNumber': { $exists: false } }
```

### String Operators

| Operator | Meaning | Case-sensitive? |
|----------|---------|-----------------|
| `$contains` | String contains substring | No (case-insensitive) |
| `$startsWith` | String starts with prefix | Yes |
| `$endsWith` | String ends with suffix | Yes |

```typescript
// Products containing "widget" (case-insensitive)
where: { 'p.name': { $contains: 'widget' } }
// Matches: "Blue Widget", "WIDGET Pro", "mini-widget"

// Products starting with "Pro"
where: { 'p.name': { $startsWith: 'Pro' } }
// Matches: "Pro Widget", "Professional" — NOT "pro widget" (case-sensitive)

// Files ending with ".pdf"
where: { 'f.name': { $endsWith: '.pdf' } }
```

## Combining Conditions

### Multiple Fields (Implicit AND)

When you specify multiple keys in `where`, they're combined with AND:

```typescript
// status is 'shipped' AND total > 100
where: {
  'o.status': 'shipped',
  'o.total': { $gt: 100 },
}
```

### $or — Match Any Condition

Use `$or` to match records that satisfy **any** of the listed conditions:

```typescript
// status is 'shipped' OR total > 500
where: {
  $or: [
    { 'o.status': 'shipped' },
    { 'o.total': { $gt: 500 } },
  ],
}
```

### $and — Match All Conditions (Explicit)

Use `$and` for explicit AND grouping, especially when combined with `$or`:

```typescript
// (status is 'shipped' OR status is 'delivered') AND total > 100
where: {
  $and: [
    { $or: [
      { 'o.status': 'shipped' },
      { 'o.status': 'delivered' },
    ]},
    { 'o.total': { $gt: 100 } },
  ],
}
```

### Complex Example

```typescript
// Premium electronics: category is 'electronics', price > 500,
// and either in stock or on pre-order
where: {
  'p.category': 'electronics',
  'p.price': { $gt: 500 },
  $or: [
    { 'p.inStock': true },
    { 'p.status': 'pre-order' },
  ],
}
```

## Advanced Select Patterns

### Conditional Fields with $cond

Use `$cond` in `select` to produce different values based on conditions:

```typescript
select: {
  name: 'o.name',
  total: 'o.total',
  tier: {
    $cond: [
      { $gte: ['$o.total', 1000] },
      'premium',
      { $cond: [
        { $gte: ['$o.total', 100] },
        'standard',
        'basic',
      ]},
    ],
  },
}
// total >= 1000 → tier: 'premium'
// total >= 100  → tier: 'standard'
// total < 100   → tier: 'basic'
```

### String Formatting

Build readable labels from source data:

```typescript
select: {
  label: { $concat: ['$p.name', ' ($', '$p.price', ')'] },
  // "Laptop ($1200)"
}
```

### Arithmetic in Select

Calculate derived values directly in the view:

```typescript
select: {
  name: 'p.name',
  price: 'p.price',
  priceWithVat: { $round: [{ $multiply: ['$p.price', 1.21] }, 2] },
  vatAmount: { $round: [{ $multiply: ['$p.price', 0.21] }, 2] },
}
```

## OrderBy

The `orderBy` field specifies how results are sorted. It's an array of sort specifications:

```typescript
orderBy: [
  { field: 'total', direction: 'desc' },
]
```

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `field` | `string` | (required) | Output field name from `select` |
| `direction` | `'asc' \| 'desc'` | `'asc'` | Sort direction |

### Multi-field Sort

Sort by multiple fields — each subsequent field breaks ties from the previous:

```typescript
orderBy: [
  { field: 'category' },                       // primary: category ascending
  { field: 'price', direction: 'desc' },        // secondary: price descending
]
```

### Sort Behavior

| Value type | Sort order |
|-----------|-----------|
| `null` / `undefined` | Sorts first (before other values) |
| Numbers | Numeric comparison |
| Strings | Locale-aware comparison (`localeCompare`) |
| Mixed types | Converted to strings for comparison |

## Limit

The `limit` field caps the number of results **after** filtering and sorting:

```typescript
// Top 5 most expensive products
{
  name: 'topProducts',
  from: { p: 'products' },
  select: { name: 'p.name', price: 'p.price' },
  orderBy: [{ field: 'price', direction: 'desc' }],
  limit: 5,
}
```

Without `orderBy`, `limit` returns an arbitrary subset — always combine `limit` with `orderBy` for meaningful results.

## Complete Example: Product Search Dashboard

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'filter-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('products', {
    key: 'id',
    schema: {
      id:       { type: 'string', required: true },
      name:     { type: 'string', required: true },
      category: { type: 'string', required: true },
      price:    { type: 'number', required: true },
      rating:   { type: 'number', required: true },
      inStock:  { type: 'boolean', required: true },
    },
  });

  const products = store.bucket('products');
  await products.insert({ id: 'p1', name: 'Laptop Pro',      category: 'electronics', price: 1200, rating: 4.5, inStock: true });
  await products.insert({ id: 'p2', name: 'Wireless Mouse',  category: 'electronics', price: 35,   rating: 4.2, inStock: true });
  await products.insert({ id: 'p3', name: 'Standing Desk',   category: 'furniture',   price: 450,  rating: 4.8, inStock: false });
  await products.insert({ id: 'p4', name: 'Monitor 27"',     category: 'electronics', price: 600,  rating: 4.6, inStock: true });
  await products.insert({ id: 'p5', name: 'Office Chair',    category: 'furniture',   price: 300,  rating: 4.1, inStock: true });
  await products.insert({ id: 'p6', name: 'USB Hub',         category: 'electronics', price: 25,   rating: 3.9, inStock: true });
  await products.insert({ id: 'p7', name: 'Desk Lamp',       category: 'furniture',   price: 80,   rating: 4.3, inStock: true });

  // View 1: Premium electronics (in stock, price > $100, rating >= 4.5)
  await logic.defineView({
    name: 'premiumElectronics',
    from: { p: 'products' },
    where: {
      'p.category': 'electronics',
      'p.price': { $gt: 100 },
      'p.rating': { $gte: 4.5 },
      'p.inStock': true,
    },
    select: {
      name: 'p.name',
      price: 'p.price',
      rating: 'p.rating',
      priceWithVat: { $round: [{ $multiply: ['$p.price', 1.21] }, 2] },
    },
    orderBy: [{ field: 'rating', direction: 'desc' }],
  });

  // View 2: Budget picks (price < $100, in stock), top 3 by rating
  await logic.defineView({
    name: 'budgetPicks',
    from: { p: 'products' },
    where: {
      'p.price': { $lt: 100 },
      'p.inStock': true,
    },
    select: {
      name: 'p.name',
      price: 'p.price',
      rating: 'p.rating',
      value: {
        $cond: [
          { $gte: ['$p.rating', 4.0] },
          'great value',
          'good value',
        ],
      },
    },
    orderBy: [{ field: 'rating', direction: 'desc' }],
    limit: 3,
  });

  // View 3: All products with availability label
  await logic.defineView({
    name: 'productList',
    from: { p: 'products' },
    select: {
      name: 'p.name',
      category: 'p.category',
      price: 'p.price',
      availability: {
        $cond: ['$p.inStock', 'In Stock', 'Out of Stock'],
      },
    },
    orderBy: [
      { field: 'category' },
      { field: 'price', direction: 'desc' },
    ],
  });

  console.log('Premium Electronics:');
  for (const p of logic.queryView('premiumElectronics')) {
    const item = p as any;
    console.log(`  ${item.name}: $${item.price} (incl. VAT: $${item.priceWithVat}), rating ${item.rating}`);
  }
  // Premium Electronics:
  //   Monitor 27": $600 (incl. VAT: $726), rating 4.6
  //   Laptop Pro: $1200 (incl. VAT: $1452), rating 4.5

  console.log('\nBudget Picks (top 3):');
  for (const p of logic.queryView('budgetPicks')) {
    const item = p as any;
    console.log(`  ${item.name}: $${item.price} — ${item.value}`);
  }
  // Budget Picks (top 3):
  //   Desk Lamp: $80 — great value
  //   Wireless Mouse: $35 — great value
  //   USB Hub: $25 — good value

  console.log('\nFull Product List:');
  for (const p of logic.queryView('productList')) {
    const item = p as any;
    console.log(`  [${item.category}] ${item.name}: $${item.price} — ${item.availability}`);
  }
  // Full Product List:
  //   [electronics] Laptop Pro: $1200 — In Stock
  //   [electronics] Monitor 27": $600 — In Stock
  //   [electronics] Wireless Mouse: $35 — In Stock
  //   [electronics] USB Hub: $25 — In Stock
  //   [furniture] Standing Desk: $450 — Out of Stock
  //   [furniture] Office Chair: $300 — In Stock
  //   [furniture] Desk Lamp: $80 — In Stock

  await logic.destroy();
  await store.stop();
}

main();
```

## Exercise

Given an `employees` bucket with fields `id`, `name`, `department`, `salary`, and `yearsOfService`, create a view called `seniorHighEarners` that:

1. Filters to employees with `salary` >= 80000 AND `yearsOfService` >= 5
2. Outputs `name`, `department`, `salary`, and a computed field `bonus` (10% of salary if yearsOfService >= 10, otherwise 5% of salary)
3. Sorts by `bonus` descending
4. Limits to top 10

<details>
<summary>Solution</summary>

```typescript
await logic.defineView({
  name: 'seniorHighEarners',
  from: { e: 'employees' },
  where: {
    'e.salary': { $gte: 80000 },
    'e.yearsOfService': { $gte: 5 },
  },
  select: {
    name: 'e.name',
    department: 'e.department',
    salary: 'e.salary',
    bonus: {
      $round: [
        { $multiply: [
          '$e.salary',
          { $cond: [
            { $gte: ['$e.yearsOfService', 10] },
            0.10,
            0.05,
          ]},
        ]},
        2,
      ],
    },
  },
  orderBy: [{ field: 'bonus', direction: 'desc' }],
  limit: 10,
});
```

**Key points:**

- `where` combines two conditions with implicit AND
- `bonus` uses `$cond` to select between 10% and 5% based on `yearsOfService`
- `$round` ensures clean decimal output
- `orderBy` + `limit` together give "top 10 by bonus"

</details>

## Summary

- **Equality** is the default `where` behavior: `{ 'o.status': 'shipped' }`
- **Operators** enable rich filtering: `$eq`, `$neq`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`, `$between`, `$contains`, `$startsWith`, `$endsWith`
- Multiple operators on the same field combine with **AND**: `{ $gte: 50, $lte: 500 }`
- Multiple field conditions combine with **implicit AND**
- **`$or`** and **`$and`** provide explicit logical grouping
- **`$contains`** is case-insensitive; `$startsWith` and `$endsWith` are case-sensitive
- Use **expressions** in `select` for computed output fields (`$cond`, `$multiply`, `$concat`, etc.)
- **`orderBy`** sorts by output field names with optional `direction` (`'asc'` or `'desc'`)
- **`limit`** caps results after sorting — always combine with `orderBy`

## API Reference

- [Derived Views](../../reference/derived-views.md) — `DerivedViewDefinition`, `where`, `orderBy`, `limit`
- [View Compiler](../../reference/view-compiler.md) — Filter operators

---

Next: [Join Basics](../06-joins/01-join-basics.md)
