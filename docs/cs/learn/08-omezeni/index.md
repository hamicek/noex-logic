# Část 8: Omezení

Vynucujte integritu dat deklarováním pravidel, která musí záznamy splnit, než jsou mutace přijaty. Omezení zachytí nevalidní data **dříve**, než se dostanou do store — žádný manuální validační boilerplate není potřeba.

| Kapitola | Popis |
|----------|-------|
| [8.1 Omezení záznamů](./01-omezeni-zaznamu.md) | Validace jednoho záznamu s `ConstraintDefinition`, `validateRecord()` a `ConstraintViolationError` |
| [8.2 Skupinová omezení](./02-skupinova-omezeni.md) | Validace napříč záznamy se `scope: 'group'`, `groupBy` a `validateGroup()` |
| [8.3 Vzory omezení](./03-vzory-omezeni.md) | Praktické vzory: rozsahy, výčty, business pravidla a kombinace omezení s vypočítanými položkami |

---

Zpět na [Učební cestu](../index.md) | Další část: [Reaktivita](../09-reaktivita/index.md)
