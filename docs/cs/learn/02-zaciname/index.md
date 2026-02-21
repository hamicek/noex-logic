# Část 2: Začínáme

Tato sekce pokrývá základní stavební bloky noex-logic. Naučíte se vytvořit Logic instanci, napsat své první výrazy a definovat vypočítanou položku, která se automaticky přepočítává.

## Kapitoly

### [2.1 Vaše první Logic instance](./01-prvni-logic.md)

Vytvoření a správa Logic instance:
- Instalace
- `Logic.start()` a `LogicConfig`
- `settle()` a `destroy()`
- Kompletní příklad životního cyklu

### [2.2 Základy výrazů](./02-zaklady-vyrazu.md)

Pochopení základů výrazového jazyka:
- Literály, reference polí a operátory
- `EvalContext` — kontext vyhodnocování
- Vnořování a skládání
- Funkční kalkulačka objednávek

### [2.3 První vypočítaná položka](./03-prvni-vypocitana-polozka.md)

Definice první automaticky vypočítané hodnoty:
- `defineComputed()` a `ComputedFieldDefinition`
- Automatický přepočet při vložení a aktualizaci
- `settle()` pro spolehlivé testovací aserce
- Jednoduchý příklad e-shopu

## Cvičení

Na konci této sekce vytvoříte produktový katalog s vypočítanými prodejními cenami.

---

Začněte s: [Vaše první Logic instance](./01-prvni-logic.md)
