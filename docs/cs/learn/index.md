# Naučte se noex-logic

Komplexní příručka pro Node.js vývojáře, kteří chtějí zvládnout deklarativní business logiku. Tato příručka učí nejen API, ale hlavně **způsob myšlení** ve výrazech řízených vypočítaných položkách, odvozených pohledech a integritních omezeních.

## Pro koho je tato příručka?

- Node.js / TypeScript vývojáři (intermediate+)
- Znáte základy `@hamicek/noex-store` (buckety, schémata, CRUD)
- Nepotřebujete předchozí zkušenosti s SQL nebo Datalogem
- Hledáte deklarativní způsob, jak vyjádřit vypočítané hodnoty, dotazy napříč buckety a validační pravidla

## Cesta učení

### Část 1: Úvod

Pochopte, proč deklarativní logická vrstva existuje a jaké problémy řeší.

| Kapitola | Popis |
|----------|-------|
| [1.1 Proč noex-logic?](./01-uvod/01-proc-logic.md) | Problémy s ručně psanými vypočítanými hodnotami, ad-hoc pohledy a rozptýlenou validací |
| [1.2 Klíčové koncepty](./01-uvod/02-klicove-koncepty.md) | Přehled Expression Evaluator, vypočítaných položek, odvozených pohledů a integritních omezení |

### Část 2: Začínáme

Naučte se základní stavební bloky.

| Kapitola | Popis |
|----------|-------|
| [2.1 Vaše první Logic instance](./02-zaciname/01-prvni-logic.md) | Instalace, `Logic.start()`, životní cyklus a úklid |
| [2.2 Základy výrazů](./02-zaciname/02-zaklady-vyrazu.md) | Literály, reference polí, operátory, vnořování a `EvalContext` |
| [2.3 První vypočítaná položka](./02-zaciname/03-prvni-vypocitana-polozka.md) | `defineComputed()`, automatický přepočet při vložení a aktualizaci |

### Část 3: Výrazový jazyk

Zvládněte kompletní systém výrazů.

| Kapitola | Popis |
|----------|-------|
| [3.1 Kategorie operátorů](./03-vyrazovy-jazyk/01-kategorie-operatoru.md) | Všech 6 kategorií: aritmetické, porovnávací, logické, řetězcové, datumové, agregační |
| [3.2 Reference polí](./03-vyrazovy-jazyk/02-reference-poli.md) | Jednoduché reference, tečková cesta, nedefinovaná pole a kontextové proměnné |
| [3.3 Vnořování a skládání](./03-vyrazovy-jazyk/03-vnoreni-a-skladani.md) | Složité výrazy s `$cond`, cenové vzorce a dynamické popisky |
| [3.4 Validace](./03-vyrazovy-jazyk/04-validace.md) | `validateExpression()`, `ValidationResult` a bezpečné zpracování uživatelského vstupu |

### Část 4: Vypočítané položky

Automatizujte výpočty napříč daty.

| Kapitola | Popis |
|----------|-------|
| [4.1 Definice vypočítaných položek](./04-vypocitane-polozky/01-definice-vypocitanych-polozek.md) | `ComputedFieldDefinition`, `defineComputed()`, `dropComputed()` |
| [4.2 Řetězce závislostí](./04-vypocitane-polozky/02-retezce-zavislosti.md) | Topologické řazení, detekce cyklů a víceúrovňové závislosti |
| [4.3 Životní cyklus přepočtu](./04-vypocitane-polozky/03-zivotni-cyklus-prepoctu.md) | Kdy se přepočet spouští, prevence nekonečných smyček a `settle()` |

### Část 5: Odvozené pohledy — základy

Vytvářejte deklarativní dotazy napříč buckety.

| Kapitola | Popis |
|----------|-------|
| [5.1 Co jsou odvozené pohledy?](./05-odvozene-pohledy-zaklady/01-co-jsou-pohledy.md) | Koncept, `DerivedViewDefinition`, `defineView()` a `queryView()` |
| [5.2 Pohledy jednoho zdroje](./05-odvozene-pohledy-zaklady/02-pohledy-jednoho-zdroje.md) | Filtrování, výběr polí a aliasy nad jedním bucketem |
| [5.3 Filtrování a výběr](./05-odvozene-pohledy-zaklady/03-filtrovani-a-vyber.md) | `where`, vypočítaná select pole, `orderBy` a `limit` |

### Část 6: Spojení

Kombinujte data z více bucketů.

| Kapitola | Popis |
|----------|-------|
| [6.1 Základy spojení](./06-spojeni/01-zaklady-spojeni.md) | Více zdrojů ve `from`, equi-join podmínky a cross-alias select |
| [6.2 Dotazy více zdrojů](./06-spojeni/02-dotazy-vice-zdroju.md) | Tříúrovňové joiny, post-join filtrování a úvahy o výkonu |
| [6.3 Reference pohled-na-pohled](./06-spojeni/03-pohled-na-pohled.md) | Syntaxe `@viewName`, detekce cyklů a vrstvené pohledy |

### Část 7: Agregace

Seskupování a sumarizace dat.

| Kapitola | Popis |
|----------|-------|
| [7.1 Základy groupBy](./07-agregace/01-zaklady-groupby.md) | Seskupování podle jednoho a více polí, kontextová proměnná `$group` |
| [7.2 Agregační operátory](./07-agregace/02-agregatni-operatory.md) | `$sum`, `$avg`, `$min`, `$max`, `$count` ve skupinových pohledech |
| [7.3 Složité agregace](./07-agregace/03-slozite-agregace.md) | Joiny + groupBy + having, vnořené výrazy v select |

### Část 8: Omezení

Deklarativní vynucování integrity dat.

| Kapitola | Popis |
|----------|-------|
| [8.1 Omezení záznamů](./08-omezeni/01-omezeni-zaznamu.md) | `ConstraintDefinition`, `validateRecord()`, `ConstraintViolationError` |
| [8.2 Skupinová omezení](./08-omezeni/02-skupinova-omezeni.md) | `scope: 'group'`, `groupBy`, `validateGroup()` |
| [8.3 Vzory omezení](./08-omezeni/03-vzory-omezeni.md) | Rozsahy, business pravidla, validace vypočítaných položek |

### Část 9: Reaktivita

Udržujte pohledy automaticky aktuální.

| Kapitola | Popis |
|----------|-------|
| [9.1 Reaktivní pohledy](./09-reaktivita/01-reaktivni-pohledy.md) | `reactive: true`, automatická aktualizace při změně zdrojových dat |
| [9.2 Odběr a odhlášení](./09-reaktivita/02-odber-a-odhlaseni.md) | `subscribeView()`, sémantika callbacků a úklid |
| [9.3 Settle a testování](./09-reaktivita/03-settle-a-testovani.md) | `logic.settle()`, vzory pro testování reaktivních pohledů |

### Část 10: Perzistence

Ukládání a obnova definic logiky.

| Kapitola | Popis |
|----------|-------|
| [10.1 Ukládání definic](./10-perzistence/01-ukladani-definic.md) | Volba `persistence`, automatické ukládání/mazání, prefixy klíčů |
| [10.2 Obnova při startu](./10-perzistence/02-obnova-pri-startu.md) | Pořadí načítání, ošetření chyb a obnova po restartu |

### Část 11: Architektura

Pochopení vnitřního fungování.

| Kapitola | Popis |
|----------|-------|
| [11.1 Tok dat](./11-architektura/01-tok-dat.md) | Store eventy, Logic subsystémy a orchestrační pipeline |
| [11.2 Strategie materializace](./11-architektura/02-strategie-materializace.md) | Full, incremental-simple, incremental-join, incremental-aggregate |
| [11.3 Výkon](./11-architektura/03-vykon.md) | Tipy na optimalizaci, paměťová náročnost a benchmarking |

### Část 12: Projekty

Aplikujte vše v reálných projektech.

| Kapitola | Popis |
|----------|-------|
| [12.1 Fakturační systém](./12-projekty/01-fakturacni-system.md) | Vypočítané součty, pohledy napříč buckety, validace a reaktivní dashboard |
| [12.2 Analytický dashboard](./12-projekty/02-analyticky-dashboard.md) | Agregace v reálném čase s reaktivními pohledy a groupBy |
| [12.3 Sklad s pravidly](./12-projekty/03-sklad-s-pravidly.md) | Sledování zásob, omezení a integrace s noex-rules |

## Formát kapitol

Každá kapitola obsahuje:

1. **Úvod** - Co se naučíte a proč je to důležité
2. **Teorie** - Vysvětlení konceptu s ASCII diagramy a srovnávacími tabulkami
3. **Příklad** - Kompletní spustitelný TypeScript kód s postupnými kroky
4. **Cvičení** - Praktický úkol s řešením
5. **Shrnutí** - Klíčové poznatky
6. **Další kroky** - Odkaz na další kapitolu

## Získání pomoci

- [API Reference](../reference/index.md) - Kompletní API dokumentace

---

Připraveni začít? Začněte s [Proč noex-logic?](./01-uvod/01-proc-logic.md)
