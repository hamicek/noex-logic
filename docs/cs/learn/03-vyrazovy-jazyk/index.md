# Kapitola 3: Vyrazovy jazyk

Tato sekce se podrobne zabava celym systemem vyrazu. Uz znate zaklady — literaly, reference poli a nekolik operatoru. Nyni si osvojite vsech 38 vestavnych operatoru, naucite se pokrocile vzory pro reference poli, skladani slozitych vnorenych vyrazu a validaci uzivatelem dodanych vyrazu pred vyhodnocenim.

## Kapitoly

### [3.1 Kategorie operatoru](./01-kategorie-operatoru.md)

Vsech 38 operatoru usporadanych podle kategorii:
- Aritmeticke, porovnavaci, logicke, retezcove, datumove a agregacni
- 2–3 priklady na kategorii
- Chovani pri null hodnotach a okrajove pripady

### [3.2 Reference poli](./02-reference-poli.md)

Pristup k datum ze zaznamu a promennych:
- Jednoduche reference a teckova notace cest
- Chovani pri nedefinovanych polich
- Kontextove promenne pres `vars`

### [3.3 Vnoreni a skladani](./03-vnoreni-a-skladani.md)

Tvorba slozitych vyrazu z jednoduchych casti:
- Podminkova logika s `$cond`
- Cenove vzorce se slevami a dani
- Dynamicke stitky a vicekrokove vypocty

### [3.4 Validace](./04-validace.md)

Kontrola vyrazu pred vyhodnocenim:
- `validateExpression()` a `ValidationResult`
- Chybove zpravy pro bezne chyby
- Bezpecne zpracovani uzivatelem dodanych vyrazu

## Cviceni

Na konci teto sekce sestavite kompletni kalkulator fakturacni polozky s podminkovymi slevami, dani, zpracovanim dat a validaci vstupu.

---

Zacnete s: [Kategorie operatoru](./01-kategorie-operatoru.md)
