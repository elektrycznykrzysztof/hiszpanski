# TXT import and SSML export

## TXT format

One pair per non-empty line, no header, Spanish first:

```
Buenos días - Dzień dobry
¿Cómo te llamas? - Jak masz na imię?
Tengo veintitrés años. - Mam dwadzieścia trzy lata.
Trabajo en un banco. - Pracuję w banku.
```

Rules (`apps/api/src/modules/import/txt-parser.ts`):

- UTF-8 with or without BOM; LF, CRLF or CR line endings. Invalid UTF-8 rejects the file
  (`422 invalid_encoding`).
- Empty and whitespace-only lines are skipped; line numbers in the preview are the physical
  line numbers in the file.
- The line is split at the **first** `-`, `–` or `—` that has whitespace on **both** sides.
  Hyphens inside words (`mal-educado`, `e-mail`) are kept; later separators belong to the
  translation (`a - b - c` → `a` | `b - c`).
- Both sides are trimmed and stored in NFC; inner spelling, case, accents and punctuation are
  preserved; pair order follows the file.
- Errors: missing separator, empty Spanish/Polish side, characters not allowed in XML 1.0
  (control characters, U+FFFE/U+FFFF), more than 300 characters on a side.

Limits: **256 KB per file** and **2000 pairs per import** (checked in the browser and again
on the server, `413 payload_too_large`).

### Duplicates and shared pairs

Two pairs are identical when both sides match after NFC normalisation and whitespace
collapsing (case and accents are significant). Then:

- repeated inside the file → marked „Para powtórzona w pliku” and skipped;
- already in this lesson → „Para już jest w tej lekcji”, skipped, progress untouched;
- already in **another** lesson → linked to this lesson too (shown in both lists and both
  exports) but the cards and history are shared, so it is never scheduled twice;
- same Spanish with a different Polish translation → a separate valid pair (both answers are
  then accepted for that question).
- removed from this lesson earlier („Usuń z lekcji”) → brought back with its progress and
  recording.

The same rules apply to „Dodaj słówko” in the lesson's „Słówka” section. The SSML export
contains only the lesson's active items, in their order, with the user's corrections.

### Workflow

1. Lesson page → „Importuj TXT” → choose the file.
2. Preview (`POST /api/lessons/:n/import/preview`, read-only): two columns, counts of valid,
   invalid and duplicate lines, error line number + content + reason, and how many new
   texts already have a recording. Importing never sends anything to Azure; recordings of
   imported pairs are generated with „Wygeneruj brakujące nagrania” on the lesson page (see [audio.md](audio.md)).
3. Fix erroneous lines in place or tick „Pomiń ten wiersz”. Saving is disabled until every
   error is fixed or explicitly skipped. „Anuluj” changes nothing.
4. „Zatwierdź import” (`POST /api/lessons/:n/import`) — the server validates every pair
   again and writes everything in one transaction; any invalid pair aborts the whole import
   with `422` and per-line reasons.

Imports never create lessons; create the lesson first („Dodaj lekcję”).

## SSML export

Button „Pobierz SSML (.txt)” on every non-empty lesson →
`GET /api/lessons/:number/ssml[?profile=custom]`:

- `Content-Type: text/plain; charset=utf-8`, `Content-Disposition: attachment; filename="<number>.txt"`
  (lesson number, not database id), UTF-8 without BOM. Works on phones (plain download link).
- Contains every pair linked to the lesson in list order, regardless of learning results;
  one block per pair (not per card). Cards borrowed from other lessons for a review are not
  included.
- Generated locally (`modules/ssml/lesson-ssml.ts`); nothing is sent to Azure and no MP3 is
  synthesised.
- Fixed parameters independent of the flashcard TTS settings: Polish voice
  `pl-PL-ZofiaNeural` at normal rate, then 1000 ms, Spanish `es-ES-AlvaroNeural` at 0.85,
  1500 ms, again at 1.0, and 2000 ms **only between pairs**. All breaks are inside `voice`.
- The file is only XML: starts with `<speak`, ends with `</speak>`; no XML declaration,
  comments, Markdown or titles.
- Text is written as XML text nodes with `& < > " '` escaped, so nothing from the user's file
  can become markup.

### Profiles

| Profile | Root element |
| --- | --- |
| Azure (default) | `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="pl-PL">` |
| Nagłówek własny | `<speak version="1.0" xmlns="http://w3.org" xml:lang="pl-PL">` — only the namespace differs. The UI warns that this shortened address is not the standard SSML namespace; the warning is never written into the file. |

The choice is remembered in the browser (`localStorage`).

### Example (first two sample lines, Azure profile)

```xml
<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="pl-PL">
  <voice name="pl-PL-ZofiaNeural">Dzień dobry<break time="1000ms"/></voice>
  <voice name="es-ES-AlvaroNeural">
    <prosody rate="0.85">Buenos días</prosody>
    <break time="1500ms"/>
    <prosody rate="1.0">Buenos días</prosody>
    <break time="2000ms"/>
  </voice>
  <voice name="pl-PL-ZofiaNeural">Jak masz na imię?<break time="1000ms"/></voice>
  <voice name="es-ES-AlvaroNeural">
    <prosody rate="0.85">¿Cómo te llamas?</prosody>
    <break time="1500ms"/>
    <prosody rate="1.0">¿Cómo te llamas?</prosody>
  </voice>
</speak>
```

For N pairs the file contains 2N `voice`, 2N `prosody`, N × 1000 ms, N × 1500 ms and
N − 1 × 2000 ms breaks (verified in tests with an independent XML parser).
