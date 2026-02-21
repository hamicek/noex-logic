# Životní cyklus přepočtu

Víte, že vypočítané položky se automaticky přepočítávají při vložení a aktualizaci. Ale kdy přesně se přepočet spouští? Proč aktualizace vypočítané položky nezpůsobí nekonečnou smyčku? A jak `settle()` zajišťuje, že můžete bezpečně číst výsledky? Tato kapitola odpovídá na tyto otázky podrobným prozkoumáním životního cyklu přepočtu.

## Co se naučíte

- Přesně kdy se přepočet spouští (a kdy ne)
- Jak funguje detekce změny zdrojových polí
- Proč aktualizace vypočítaných položek nezpůsobují nekonečné smyčky
- Jak `settle()` funguje interně
- Vzory pro testování vypočítaných položek

## Kdy se přepočet spouští

Přepočet je řízen dvěma událostmi store:

### Při vložení

Každé vložení do bucketu s vypočítanými položkami spouští přepočet — žádné podmínky, žádné výjimky. Systém vyhodnotí všechny vypočítané položky pro nový záznam:

```text
  store.bucket('items').insert({ id: '1', qty: 5, price: 10 })
        │
        ▼
  Store emituje 'bucket.items.inserted'
        │
        ▼
  ComputedManager.#handleInserted()
        │
        ▼
  Přepočet VŠECH vypočítaných položek pro tento záznam
  (bez ohledu na to, která pole byla poskytnuta)
```

### Při aktualizaci — pouze když se změnily zdrojové závislosti

Aktualizace jsou selektivnější. Systém kontroluje, zda se změnila **jakákoli zdrojová závislost** mezi starým a novým záznamem. Pokud se žádná nezměnila, přepočet je zcela přeskočen:

```typescript
await logic.defineComputed('items', {
  total: {
    depends: ['qty', 'price'],  // zdrojové závislosti
    expr: { $multiply: ['$qty', '$price'] },
  },
});

// Aktualizace závislosti → přepočítá
await items.update('1', { qty: 8 });       // 'qty' je v depends → přepočet
await items.update('1', { price: 15 });    // 'price' je v depends → přepočet

// Aktualizace nezávislosti → NEPŘEPOČÍTÁ
await items.update('1', { name: 'Widget' }); // 'name' není v depends → přeskočení
```

Detekce změny používá porovnání hodnot, ne referenční rovnost:

```text
  store.bucket('items').update('1', { qty: 8 })
        │
        ▼
  Store emituje 'bucket.items.updated' s oldRecord a newRecord
        │
        ▼
  ComputedManager.#handleUpdated()
        │
        ▼
  Pro každou zdrojovou závislost:
    Je resolveField(oldRecord, field) !== resolveField(newRecord, field)?
        │
        ├── Ano pro jakékoli pole → přepočet
        └── Ne pro všechna pole → přeskočení (žádná práce potřeba)
```

### Rovnost hodnot

Detekce změny porovnává hodnoty pečlivě:

| Porovnání | Výsledek | Poznámky |
|-----------|----------|----------|
| `5 === 5` | rovno | Stejná primitivní hodnota |
| `5 !== 8` | změněno | Různé hodnoty |
| `NaN` vs `NaN` | rovno | Speciálně ošetřen |
| `{ a: 1 }` vs `{ a: 1 }` | rovno | JSON porovnání pro objekty |
| `null` vs `undefined` | změněno | Různé |

To znamená, že aktualizace pole na stejnou hodnotu, kterou už má, **nespouští** přepočet.

## Proč aktualizace vypočítaných položek nesmyčkují

Když systém přepočítá a zapíše `{ total: 80 }` zpět do záznamu, je to aktualizace store. Emituje další událost `updated`. Proč to nespouští další přepočet?

Odpověď spočívá v rozlišení mezi **zdrojovými závislostmi** a **hodnotami vypočítaných položek**:

```text
  Zdrojová pole:      qty, price      ← uvedeno v 'depends'
  Vypočítané položky: total           ← položka, která se počítá

  Krok 1: Uživatel aktualizuje qty z 5 na 8
          → 'qty' je zdrojová závislost → změněna → PŘEPOČET
          → total se stane 80

  Krok 2: Systém zapíše { total: 80 }
          → Store emituje událost 'updated'
          → Kontrola zdrojových závislostí: qty? stejná. price? stejná.
          → Žádná zdrojová závislost se nezměnila → PŘESKOČENÍ

  Žádná nekonečná smyčka.
```

Klíčový postřeh: **aktualizace vypočítaných položek modifikují pouze hodnoty vypočítaných položek** a handler kontroluje pouze **zdrojová pole** na změny. Protože vypočítané položky nikdy nejsou v množině zdrojových polí, událost aktualizace vypočítanou položkou je vždy přeskočena.

Jde o strukturální záruku, ne mechanismus založený na příznacích. Neexistuje žádný příznak `isComputedUpdate`, který by mohl selhat nebo být zapomenut. Architektura činí nekonečné smyčky nemožnými.

```text
  Uživatelská mutace                 Aktualizace výpočtů
  ┌─────────────────┐             ┌─────────────────┐
  │ update('1', {   │             │ update('1', {   │
  │   qty: 8        │  spouští    │   total: 80     │  zdrojové záv.
  │ })              │────────────▶│ })              │───nezměněny──▶ STOP
  └─────────────────┘  přepočet   └─────────────────┘
        │                               │
        ▼                               ▼
  Zdrojová záv. 'qty'            Zdrojové záv. 'qty', 'price'
  změněna: 5→8                   nezměněny (obě stejné)
  → PŘEPOČET                     → PŘESKOČENÍ
```

## Jak funguje settle()

Přepočet je **asynchronní**. Když se spustí událost vložení nebo aktualizace, přepočet je zařazen jako mikrotask. To znamená, že vypočítané hodnoty nejsou dostupné okamžitě:

```typescript
await items.insert({ id: '1', qty: 5, price: 10 });
// V tomto okamžiku událost 'inserted' byla emitována,
// ale přepočet ještě neskončil.

const record = await items.get('1');
// record.total může být undefined — race condition!
```

`logic.settle()` čeká na dokončení všech probíhajících přepočtů:

```typescript
await items.insert({ id: '1', qty: 5, price: 10 });
await logic.settle();

const record = await items.get('1');
// record.total je zaručeně 50
```

### Uvnitř settle()

Proces settle má dvě vrstvy:

```text
  logic.settle()
        │
        ▼
  1. computed.settle()
     ├── store.settle()           ← čeká na probíhající události store
     └── while (inflight > 0):
         ├── await all inflight   ← čeká na přepočty
         └── store.settle()       ← čeká na události store z přepočtů
        │
        ▼
  2. views.settle()               ← čeká na obnovu pohledů (pokryto později)
```

Smyčka v kroku 1 je důležitá: přepočet zapisuje do store, což může spustit další událost (i když u vypočítaných položek kontrola zdrojových závislostí zabraňuje kaskádě). Smyčka zajišťuje, že vše je opravdu usazeno.

## Vzory pro testování

### Vzor 1: Vložení → Settle → Ověření

Nejběžnější vzor:

```typescript
const items = store.bucket('items');

await items.insert({ id: '1', qty: 5, price: 10 });
await logic.settle();

const record = await items.get('1') as any;
expect(record.total).toBe(50);
```

### Vzor 2: Aktualizace → Settle → Ověření

```typescript
await items.update('1', { qty: 8 });
await logic.settle();

const record = await items.get('1') as any;
expect(record.total).toBe(80);
```

### Vzor 3: Více mutací → Jeden Settle

Pokud provedete více změn, potřebujete pouze jedno `settle()` na konci:

```typescript
await items.insert({ id: '1', qty: 5, price: 10 });
await items.insert({ id: '2', qty: 3, price: 20 });
await items.update('1', { qty: 8 });
await logic.settle();

const r1 = await items.get('1') as any;
const r2 = await items.get('2') as any;
expect(r1.total).toBe(80);
expect(r2.total).toBe(60);
```

### Vzor 4: Ověření nepřepočtu

Pro ověření, že aktualizace nezávislé položky nespouští přepočet, zkontrolujte, že vypočítaná hodnota zůstává nezměněna:

```typescript
await items.insert({ id: '1', qty: 5, price: 10 });
await logic.settle();

const before = await items.get('1') as any;
expect(before.total).toBe(50);

// Aktualizace nezávislého pole
await items.update('1', { name: 'Widget' });
await logic.settle();

const after = await items.get('1') as any;
expect(after.total).toBe(50); // nezměněno — žádný přepočet
```

## Kompletní příklad: Sledování přepočtu

Kompletní test demonstrující celý životní cyklus přepočtu:

```typescript
import { Store } from '@hamicek/noex-store';
import { Logic } from '@hamicek/noex-logic';

async function main() {
  const store = await Store.start({ name: 'lifecycle-demo' });
  const logic = await Logic.start({ store });

  await store.defineBucket('orders', {
    key: 'id',
    schema: {
      id:        { type: 'string', required: true },
      qty:       { type: 'number', required: true },
      unitPrice: { type: 'number', required: true },
    },
  });

  await logic.defineComputed('orders', {
    subtotal: {
      depends: ['qty', 'unitPrice'],
      expr: { $multiply: ['$qty', '$unitPrice'] },
    },
    total: {
      depends: ['subtotal'],
      expr: { $round: ['$subtotal', 2] },
    },
  });

  const orders = store.bucket('orders');

  // 1. Vložení spouští přepočet
  await orders.insert({ id: 'o1', qty: 3, unitPrice: 29.99 });
  await logic.settle();
  let record = await orders.get('o1') as any;
  console.log('Po vložení:', record.subtotal, record.total);
  // Po vložení: 89.97 89.97

  // 2. Aktualizace závislosti spouští přepočet
  await orders.update('o1', { qty: 5 });
  await logic.settle();
  record = await orders.get('o1') as any;
  console.log('Po aktualizaci qty:', record.subtotal, record.total);
  // Po aktualizaci qty: 149.95 149.95

  // 3. Aktualizace nezávislosti NESPOUŠTÍ přepočet
  await orders.update('o1', { note: 'Rush order' });
  await logic.settle();
  record = await orders.get('o1') as any;
  console.log('Po aktualizaci note:', record.subtotal, record.total);
  // Po aktualizaci note: 149.95 149.95 (nezměněno)

  // 4. Zahození vypočítaných položek — žádný další přepočet
  await logic.dropComputed('orders');
  await orders.update('o1', { qty: 10 });
  await logic.settle();
  record = await orders.get('o1') as any;
  console.log('Po zahození + aktualizaci qty:', record.subtotal, record.total);
  // Po zahození + aktualizaci qty: 149.95 149.95 (zastaralé — žádný přepočet)

  await logic.destroy();
  await store.stop();
}

main();
```

## Cvičení

Máme tuto definici vypočítané položky:

```typescript
await logic.defineComputed('products', {
  discountedPrice: {
    depends: ['price', 'discountPercent'],
    expr: { $multiply: ['$price', { $subtract: [1, { $divide: ['$discountPercent', 100] }] }] },
  },
});
```

Pro každou z následujících aktualizací určete, zda dojde k přepočtu:

1. `update('p1', { price: 200 })`
2. `update('p1', { name: 'New Name' })`
3. `update('p1', { discountPercent: 15 })`
4. `update('p1', { discountedPrice: 999 })`
5. `update('p1', { price: 100 })` když aktuální cena je už 100

<details>
<summary>Řešení</summary>

1. **Ano** — `price` je v `depends`
2. **Ne** — `name` není v `depends`
3. **Ano** — `discountPercent` je v `depends`
4. **Ne** — `discountedPrice` je vypočítaná položka, ne zdrojová závislost. Systém kontroluje zdrojové závislosti (`price`, `discountPercent`), které se nezměnily. Ručně nastavená hodnota bude přepsána při dalším přepočtu spuštěném změnou zdrojové závislosti.
5. **Ne** — i když `price` je v `depends`, hodnota se ve skutečnosti nezměnila (100 → 100). Kontrola rovnosti hodnot toto detekuje a přepočet přeskočí.

</details>

## Shrnutí

- Přepočet se spouští při **každém vložení** a při **aktualizacích, kde se změnily hodnoty zdrojových závislostí**
- Aktualizace nezávislých polí jsou **přeskočeny** — žádná zbytečná práce
- Porovnání rovnosti hodnot zabraňuje přepočtu, když je pole aktualizováno na stejnou hodnotu
- Aktualizace vypočítaných položek **nemohou způsobit nekonečné smyčky** — jde o strukturální záruku, ne příznak. Aktualizace výpočtů mění pouze hodnoty vypočítaných položek a pouze změny zdrojových závislostí spouštějí přepočet
- Přepočet je **asynchronní** — použijte `settle()` pro čekání na dokončení všech probíhajících přepočtů před čtením výsledků
- `settle()` vnitřně smyčkuje, dokud všechny probíhající přepočty a jejich události store nejsou plně vyřešeny
- V testech dodržujte vzor: **mutace → settle → ověření**

## Reference API

- [Computed Fields](../../reference/computed-fields.md) — `settle()`, chování přepočtu

---

Další: [Co jsou odvozené pohledy?](../05-odvozene-pohledy-zaklady/01-co-jsou-pohledy.md)
