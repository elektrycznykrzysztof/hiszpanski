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

Each unit is split, in book order, into the fewest lessons of **at most 25 pairs**, as even
as possible (unit 1: 167 pairs → 7 lessons of 24/24/24/24/24/24/23); 44 lessons in total.
They are shown as „Aula 1 — Nosotros y nosotras (2/7)” (a unit that fits in one lesson has
no suffix) and listed after the user's own lessons in unit and part order.

Lessons are identified by the fixed source id `aula-internacional-plus-1` plus the unit and
part number (unique in `lessons`) and get ordinary lesson numbers from the counter. A course
imported earlier as one lesson per unit is split on the next import: the old lesson becomes
part 1 (same number), the other parts are created, and pairs keep their learning history and
recordings. Importing again updates the same lessons: positions and pages are
refreshed, a changed Polish translation updates the existing pair in place (keeping its
learning history and recording), a changed speech text only drops that pair's recording
link. Existing user lessons, results and sessions are untouched; nothing is sent to Azure.

The user's changes survive a re-import. Each book item is identified in its unit by a
stable source key (`unit|spanish|polish` of the book text):

- an item the user edited keeps the correction; the book version is not added next to it,
  only its page reference is refreshed;
- an item the user removed stays removed (the removal is stored per lesson);
- words added by hand („Dodane ręcznie”) stay, after the book items;
- a hand-added word that matches a book item is adopted as that item, not duplicated.

Deleting a course lesson or clearing the word database in the settings also deletes these
changes; the next import brings back the original book items.

The course page shows, per lesson, how many items come from the book and how many of them
were removed or corrected, and how many words were added by hand.

Recordings: see [audio.md](audio.md).
