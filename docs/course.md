# Course: Aula Internacional Plus 1, units 0–9

The vocabulary of units 0–9 is bundled with the app as verified data, so the book's PDF is
never needed at runtime. Data file:
[`apps/api/prisma/course/aula-internacional-plus-1.txt`](../apps/api/prisma/course/aula-internacional-plus-1.txt).

| Unit | Title | Printed pages |
| --- | --- | --- |
| 0 | En el aula | 10–13 |
| 1 | Nosotros y nosotras | 14–27 |
| 2 | Quiero aprender español | 28–41 |
| 3 | ¿Dónde está Santiago? | 42–55 |
| 4 | ¿Cuál prefieres? | 56–69 |
| 5 | Tus amigos son mis amigos | 70–83 |
| 6 | Día a día | 84–97 |
| 7 | ¡A comer! | 98–111 |
| 8 | El barrio ideal | 112–125 |
| 9 | ¿Sabes conducir? | 126–139 |

„Más ejercicios”, „Más gramática” and any other source are excluded.

## Data format

```
unit|printed page|spanish|polish[|speech text][|review]
```

- `#` starts a comment line; the order of lines is the order inside the lesson.
- Spanish keeps accents, `ñ`, `ü`, `¿`, `¡`; nouns carry their article; forms like
  `alto/a` are written as two items (`alto`, `alta`).
- Speech text (what Azure reads) defaults to the Spanish text; it must not contain slashes,
  brackets or grammar labels (the loader rejects them).
- `review` marks an uncertain item: it is stored and shown with „do weryfikacji”, but never
  synthesised.
- The loader rejects unknown units and pages outside the unit's range.

Content: 987 items (unit 0: 55, 1: 167, 2: 91, 3: 82, 4: 115, 5: 121, 6: 66, 7: 100, 8: 88,
9: 102), taken from the Léxico pages and the communication/grammar boxes of each unit.

## Import

- UI: home → „Otwórz kurs” → „Importuj kurs (Aula 0–9)” / „Zaktualizuj lekcje kursu”.
- API: `POST /api/courses/aula/import`. CLI: `bun run --cwd apps/api course:import`.

Lessons are identified by the fixed source id `aula-internacional-plus-1` plus the unit
number (unique in `lessons`), shown as „Aula N — Title”, and get ordinary lesson numbers
from the counter. Importing again updates the same 10 lessons: positions and pages are
refreshed, a changed Polish translation updates the existing pair in place (keeping its
learning history and recording), a changed speech text only drops that pair's recording
link. Existing user lessons, results and sessions are untouched; nothing is sent to Azure.

Recordings: see [audio.md](audio.md).
