# Pronunciation audio (Azure Neural TTS, stored in PostgreSQL)

Flashcards play MP3 recordings that the app stores **in the database**. Azure Speech is used
only to create recordings that do not exist yet: automatically for words the user types in
„Słówka”, and for everything else only after the user approved the cost summary. Stored recordings play without Azure; a missing one falls back to the browser's own
voice (Web Speech API), so learning is never blocked.

## Configuration (`.env`)

```
TTS_PROVIDER=azure               # azure | browser (browser = never call Azure)
AZURE_SPEECH_KEY=                # backend only; never in the DB, code, logs, image or browser
AZURE_SPEECH_REGION=westeurope   # region of YOUR Speech resource
TTS_SPANISH_VOICE=es-ES-AlvaroNeural
TTS_RATE=1.0                     # prosody rate sent to Azure (old name TTS_NORMAL_RATE also works)
TTS_FALLBACK=browser             # anything else disables the browser voice fallback
TTS_LEGACY_AUDIO_PATH=/data/audio  # read-only folder with MP3 files of the previous version
```

| Situation | New synthesis | Stored recordings | Missing recording |
| --- | --- | --- | --- |
| `azure`, key + region | typed words automatically; the rest after „Wygeneruj brakujące nagrania” + confirmation | play | browser voice |
| key or region missing | **never** (button hidden, API `409`) | play | browser voice |
| `TTS_PROVIDER=browser` | never | play | browser voice |

## One recording per text

- One MP3 per distinct **speech text** (`vocabulary_entries.speech_text`): rate 1.0, format
  `audio-24khz-48kbitrate-mono-mp3`, voice `es-ES-AlvaroNeural`.
- „Odtwórz” plays it at 1.0, „Wolniej” plays **the same MP3** at 0.85 with
  `preservesPitch`, „Powtórz” plays the last chosen speed twice with a 1.5 s pause. None of
  them contacts Azure; they all fetch `GET /api/audio/entries/:entryId` (Range supported,
  ETag = SHA-256 of the bytes).
- ES→PL: audio available immediately. PL→ES: only after „Sprawdź” or „Nie wiem”.

### Recording key

`sha256(JSON.stringify([2, provider, "es-ES", voice, rate, format, text]))`, where `text` is
NFC-normalised, trimmed and has inner whitespace collapsed. Letters, accents (`días` ≠
`dias`), case and punctuation (`¿Qué?` ≠ `Qué`) are kept. Lesson, page, translation and
direction are **not** part of the key, so a text shared by several lessons or pairs has one
recording. The key is unique in the database.

### Linking

Each vocabulary entry points at the recording it plays (`audio_asset_id`). Entries without a
recording are linked to a `READY` recording of exactly their speech text whenever one
exists (after a course import, a TXT import, a generation request and on start-up). Hence:

- changing a **Polish translation** never triggers synthesis;
- changing a **speech text** drops the old link; only the new text is missing;
- after changing the voice or rate, existing recordings stay linked and are never replaced
  automatically; only texts without any recording use the new settings.

## Words typed by the user (automatic)

„Dodaj słówko” queues the word's recording in the transaction that saves the word, in course
lessons and in the user's own lessons, with no confirmation. The word is saved at once; the
worker records it in the background and the lesson page refreshes its state.

- An existing recording or job of the same text (any status) is reused, never repeated.
- Changing the Spanish text of the user's own word queues the new text and drops the old one
  if it is still waiting and unused. Changing only the translation sends nothing. A corrected
  **book** item is not automatic; it waits for the button below.
- Without a key nothing is queued („Brak nagrania”); a paused queue stays paused. The button
  below records or resumes such words, also in own lessons.

## Generation („Wygeneruj brakujące nagrania”)

Available on the course page (whole course, all 44 lessons in one approval) and on each course
lesson page. The confirmation panel shows the summary: missing unique texts, characters to
send, pairs that reuse an existing recording, items marked for review (skipped), voice and
format. Only after „Tak, wygeneruj” the API (`confirmCost: true`) queues the work; the rest
runs in the background, with no per-word questions.

In the user's own lessons the button covers only words saved with the „Słówka” form
(`lesson_entries.last_request_id` is set). Pairs imported from TXT are never synthesised (a
lesson with nothing else answers `409`); they still reuse recordings of the same text for free.

What is sent to Azure: the verified Spanish utterance only, in an escaped SSML
`<speak xml:lang="es-ES"><voice><prosody rate="1.0">…</prosody></voice></speak>`. Never the
PDF, translations, answers or progress.

## Queue (in PostgreSQL)

`pronunciation_assets` is both the queue and the store:

| Status | Meaning |
| --- | --- |
| `PENDING` | approved, waiting (or waiting for a retry time) |
| `PROCESSING` | claimed by a worker (`FOR UPDATE SKIP LOCKED`, 2-minute lock) |
| `READY` | MP3 bytes, size and checksum stored; never synthesised again |
| `FAILED` | gave up (invalid audio, permanent error, attempts exhausted); retried only on a new approval |
| `UNCERTAIN` | „do sprawdzenia”: the request was sent but no complete answer came back |

- Each text is queued once (`INSERT … ON CONFLICT DO NOTHING` on the unique key), so
  concurrent clicks, imports and several workers never cause duplicate requests.
- `request_sent_at` is written right before the HTTP request. A timeout, reset connection or
  truncated body → `UNCERTAIN`; after a crash an expired lock becomes `PENDING` if nothing
  was sent and `UNCERTAIN` otherwise. Uncertain texts are never resent automatically:
  „Ponów nagrania do sprawdzenia” (API `acceptRepeatCost: true`) does it after a warning
  about a possible second charge.
- A refused connection (nothing sent), `429` and `5xx` are retried with exponential backoff
  (2 s … 5 min), honouring `Retry-After`, up to `TTS_MAX_ATTEMPTS`, then `FAILED`.
- `401`/`403` pause the whole queue (`settings.audio_paused_reason`, shown in the UI); the
  job returns to `PENDING`. Fix the key, restart, and click the button again to resume
  (it stays enabled for waiting jobs while the queue is paused).
- `200` with a non-MP3 or empty body → `FAILED`; nothing is stored.
- Storing the bytes, setting `READY` and linking the entries happen in one transaction.
- Approved jobs survive restarts; the in-process worker continues them.

## Previous version's MP3 files

Version 1 kept two files per text in the `audio-data` volume. On start-up (and before each
generation) the app imports the normal-speed file of every text that has no recording yet:
the bytes are validated and copied into the database, **without synthesis**. The volume is
mounted read-only and the files are never deleted; you may remove the volume yourself once
you have a database backup.

## Reports

- `GET /api/courses/aula`: per lesson and course totals (pairs, unique texts, ready, missing,
  characters, pending, uncertain, failed, reused pairs). Shared texts count once in the total.
- `bun run --cwd apps/api audio:report` (or `docker compose exec app bun run --cwd apps/api
  audio:report`) prints the same from the database plus the number of stored MP3s.

## Costs

Azure bills neural TTS per character sent. Check current prices at
<https://azure.microsoft.com/pricing/details/speech/>. The course summary shows the exact
number of characters before anything is sent; every text is billed at most once (except an
explicit retry of „do sprawdzenia”).

## Testing

Azure is always mocked (`apps/api/test/support/fake-azure.ts`); automated tests never use a
real key. `test/integration/audio.test.ts` covers: 2 lessons × 3 texts with one shared →
5 syntheses, 5 MP3s, 6 links; zero calls on re-import, repeated generation, playback,
translation change, restart and backup restore; one call after deleting one recording;
concurrent requests and two workers; timeouts, crashes, refused connections, 401, 429, 5xx
and invalid audio; legacy files; playback without a key.
