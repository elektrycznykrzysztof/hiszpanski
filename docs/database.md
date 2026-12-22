# Database

PostgreSQL accessed through Prisma 7 (`prisma-client` generator, `@prisma/adapter-pg`).
Schema: [`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma). Migrations:
[`apps/api/prisma/migrations`](../apps/api/prisma/migrations).

## Model

```
Lesson 1─* LessonEntry *─1 VocabularyEntry 1─2 Card 1─1 ReviewState
                                                   └─* ReviewEvent *─0..1 SessionItem
StudySession 1─* SessionItem *─1 Card
VocabularyEntry *─0..1 PronunciationAsset (recording it plays)
Settings (singleton) · PushSubscription · Counter
```

| Table | Purpose | Keys and indexes |
| --- | --- | --- |
| `counters` | `lesson_number`: the last number given; the row is locked while numbering | PK `name` |
| `lessons` | number (stable, from the counter), optional title, `source_id` + `source_unit` + `source_part` for course lessons (max 25 pairs each) | `number` unique; unique (`source_id`, `source_unit`, `source_part`) |
| `vocabulary_entries` | one Spanish–Polish pair, original spelling + normalised keys, `speech_text` (normalised text read aloud), `needs_review`, `audio_asset_id` | unique (`spanish_key`, `polish_key`); index `polish_key` |
| `lesson_entries` | a lesson's word-list item: stable `id`, link to the pair, order, `source_page`, `source_key` (`unit\|spanish\|polish` of the book item it came from), `origin` (`SOURCE`/`MANUAL`), `status` (`ACTIVE`/`REMOVED`), `edited`, `version` (optimistic locking), `last_request_id` (idempotent saves) | PK `id`; unique (`lesson_id`, `entry_id`), (`lesson_id`, `position`), (`lesson_id`, `source_key`) |
| `cards` | one per pair and direction (`ES_PL`, `PL_ES`) | unique (`entry_id`, `direction`) |
| `review_states` | SM-2 state per card: `introduced_at`, `repetitions`, `interval_days`, `ease_factor`, `due_day` (DATE), `last_reviewed_at`, `error_count`, `attempt_count` | PK `card_id`; index `due_day`, `introduced_at` |
| `review_events` | every graded answer (history), with before/after SM-2 values | unique `session_item_id`; index (`card_id`, `answered_at`) |
| `study_sessions` | kind (`LEARN`/`REVIEW`/`PRACTICE`), status, stage, `version` | index `status` |
| `session_items` | queue: card, stage, kind (`PRIMARY`/`CORRECTION`/`ENCORE`), position, status (`PENDING`/`CHECKED`/`GRADED`), stored answer and check result | index (`session_id`, `status`, `position`) |
| `settings` | time zone (default `Europe/Warsaw`), reminder on/off and time (default `19:00`), `audio_paused_reason` | singleton `id = 1` |
| `push_subscriptions` | Web Push endpoint + keys, `last_sent_day` | unique `endpoint` |
| `pronunciation_assets` | recording job and store: SHA-256 `key`, text, voice, rate, format, status (`PENDING`/`PROCESSING`/`READY`/`FAILED`/`UNCERTAIN`), attempts, `next_attempt_at`, `locked_until`, `request_sent_at`, `last_error`, `audio` (BYTEA MP3), `byte_size`, `checksum`, `ready_at` | unique `key`; index (`status`, `next_attempt_at`) |

Foreign keys cascade from lessons to links and from entries to cards/states/events. Deleting
an entry still linked to a lesson is restricted.

Timestamps are `timestamptz` (stored in UTC). `due_day`, `next_due_day` and `last_sent_day` are
`DATE` values meaning a calendar day in the user's time zone.

### Word-list items

Removing a word from a lesson („Usuń z lekcji”) only sets the item to `REMOVED`; the pair, its
cards, schedule, history and MP3 stay. Lists, learning, corrections, SSML and audio counts use
`ACTIVE` items only. A pair with no `ACTIVE` item in any lesson is paused: it is left out of
reviews, practice, due counts and reminders until it is added or restored. A removed book item
keeps its `source_key`, which is how a re-import knows not to bring it back.

Editing a word changes only that lesson's item (`edited = true`, `version + 1`). If the pair is
used only there, the pair is corrected in place; if other lessons use it, the item is pointed
at a new (or existing) pair and the other lessons keep the original. A new pair copies the
schedule of both directions; an existing pair keeps its own. History rows are never moved.

### Bulk removal

| Action in settings | Removed | Kept |
| --- | --- | --- |
| „Wyczyść postępy nauki” | sessions, answers; every card back to "new" | lessons, words, recordings |
| „Wyczyść bazę słówek” | all pairs, lesson items (with edits and removals), cards, sessions, answers | lessons (empty), recordings |
| „Usuń zaznaczone lekcje” | the lessons, their learning sessions, pairs no other lesson contains (with progress) | shared pairs with progress and history, recordings |

Queued (`PENDING`) recordings whose text no word uses any more are cancelled, so deleted words
are never synthesised. Finished recordings are linked again when the same text returns.

## Migrations

- Versioned SQL in `prisma/migrations/<timestamp>_<name>/migration.sql`. The initial migration
  also seeds the `lesson_number` counter and the settings row.
- Development: change `schema.prisma`, run `bun run --cwd apps/api prisma:dev --name <change>`
  and commit the generated folder. Never edit a migration that was already applied anywhere.
- Production: the container entrypoint runs `prisma migrate deploy` (waiting up to ~60 s for
  the database) before the API starts. `migrate deploy` never resets data.

## Write consistency

| Operation | Guarantee |
| --- | --- |
| Create lesson | One transaction: counter row lock, increment, insert. Numbers are unique and not reused while any lesson exists; when there are no lessons, numbering starts at 1 again. |
| Import commit | One transaction; the lesson row is locked (`FOR UPDATE`), entries/cards/states use `INSERT … ON CONFLICT DO NOTHING`, so parallel imports cannot duplicate anything. Validation errors abort before any write. |
| Start session | The settings row is locked so only one session becomes `ACTIVE`; a previous active session is marked `ABANDONED` (its grades are already saved). |
| Check / override / grade | One transaction per request with `SELECT … FOR UPDATE` on the session. The request must target the current item and carry the current `version`; otherwise `409` with the fresh state. A repeated grade of an already graded item returns the state unchanged. `review_events.session_item_id` is unique. The grade, SM-2 update, correction re-queue, stage advance, next question and version bump are committed together. |
| Course import | One transaction under `pg_advisory_xact_lock(hashtext(source_id))`; lessons found by (`source_id`, `source_unit`, `source_part`), so repeated or parallel imports never create copies. |
| Audio jobs | One row per recording key (`ON CONFLICT DO NOTHING`); claimed with `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED)` and a 2-minute lock. `request_sent_at` is set before the request; an expired lock becomes `PENDING` (not sent) or `UNCERTAIN` (sent). Bytes + `READY` + entry links are written in one transaction. |
| Bulk removal | One transaction that first takes the locks of every other writer (settings row, course advisory lock, lesson and session rows), so it never interleaves with grading, imports or edits. |
| Push reminders | `UPDATE push_subscriptions SET last_sent_day = today WHERE last_sent_day IS DISTINCT FROM today` claims the day before sending, so one device gets at most one reminder per day. |

## Backup

One `pg_dump` covers lessons, vocabulary, progress and recordings; see
[deployment.md](deployment.md#backup-and-restore).
