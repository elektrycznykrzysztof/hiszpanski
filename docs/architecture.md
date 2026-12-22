# Architecture

Single-user web app for learning Spanish (Polish UI). One Docker image runs the Bun/Elysia
API and serves the production Vue build; PostgreSQL runs as a separate Compose service and is
the single source of truth for progress on every device.

```
┌──────────── browser (phone / desktop) ────────────┐
│ Vue 3 SPA  ── fetch /api/* ──┐   <audio> /api/audio/…  │
│ speechSynthesis (fallback)   │   service worker (push) │
└──────────────────────────────┼─────────────────────────┘
                               ▼
┌──────────────── app container (Bun) ───────────────────┐
│ Elysia routes  →  use cases  →  pure domain modules     │
│      │              │                                   │
│      │              ├─ Prisma (adapter-pg) ──► PostgreSQL│
│      │                 (MP3 bytes in pronunciation_assets)│
│ AudioWorker (in-process, jobs in PostgreSQL) ─► Azure TTS│
│ Reminder loop (every minute) ─► Web Push services        │
└─────────────────────────────────────────────────────────┘
```

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/api` | Bun + Elysia REST API, Prisma schema/migrations, background audio worker, reminder loop |
| `apps/web` | Vue 3 + Vite SPA (Composition API, strict TypeScript) |
| `packages/shared` | API contracts (DTO types), shared constants and tiny pure helpers used by both sides |
| `docs` | This documentation |

## Backend modules (`apps/api/src/modules`)

Each feature folder groups routes, use cases and pure logic. Routes do transport and input
validation only; use cases coordinate database writes; algorithms are framework- and
database-free.

| Module | Pure logic (no I/O) | Use cases / I/O | Routes |
| --- | --- | --- | --- |
| `lessons` | – | `lesson-repository.ts` (atomic numbering, listing), `lesson-items.ts` (add/edit/remove/restore words) | `lesson-routes.ts`, `lesson-item-routes.ts` |
| `import` | `txt-parser.ts`, `text-normalize.ts` | `import-preview.ts`, `import-commit.ts`, `entry-lookup.ts` | `import-routes.ts` |
| `answers` | `answer-check.ts` | – | – |
| `scheduling` | `sm2.ts`, `review-ranking.ts` | – | – |
| `sessions` | `session-queue.ts` | `session-flow.ts` (start, stages), `session-grading.ts` (check/override/grade), `session-builder.ts`, `session-state.ts`, `session-summary.ts`, `session-sync.ts` (word-list changes in running sessions), `dashboard.ts` | `session-routes.ts` |
| `reminders` | – | `settings-repository.ts`, `reminder-scheduler.ts`, `push-sender.ts` | `reminder-routes.ts` |
| `audio` | `recording-spec.ts` (key), `utterance-ssml.ts`, `mp3.ts`, `audio-stats.ts` | `azure-tts-client.ts`, `audio-repository.ts` (queue + BYTEA store), `legacy-audio.ts` (old files), `audio-worker.ts`, `audio-service.ts` | `audio-routes.ts` |
| `course` | `course-catalog.ts` (units, pages), `course-data.ts` (parser/validator) | `course-import.ts` (idempotent upsert), `course-overview.ts` | `course-routes.ts` |
| `maintenance` | – | `clear-data.ts` (progress, words), `delete-lessons.ts`, `data-lock.ts`, `reset-learning.ts` (command line) | `maintenance-routes.ts` |
| `ssml` | `xml.ts`, `lesson-ssml.ts` | – | `ssml-routes.ts` |
| `health` | – | – | `health-routes.ts` |

`platform/` holds cross-cutting infrastructure: `calendar.ts` (time-zone calendar days),
`clock.ts` (injectable clock), `db.ts`, HTTP error helpers, static file serving and optional
Basic auth.

### Dependency rules

- `scheduling`, `answers`, `ssml/lesson-ssml`, `import/txt-parser`, `sessions/session-queue`
  import nothing from Prisma, Elysia or the file system.
- The Azure client (`azure-tts-client.ts`) knows nothing about jobs or storage; the worker
  combines client + queue repository; the Vue player only talks to `/api/audio/...` and
  never triggers synthesis.
- The clock and random source are injected (`AppContext`), so tests control time and
  stage-2 shuffling.
- `packages/shared` contains only types/constants that both apps really use.

## Frontend (`apps/web/src`)

| Folder | Responsibility |
| --- | --- |
| `api/` | `client.ts` (fetch wrapper, typed `ApiError`), `endpoints.ts` (one function per endpoint) |
| `features/home` | dashboard, reminder banner, lesson creation and list |
| `features/lessons` | lesson page, SSML download, recording status |
| `features/words` | „Słówka”: word list with add/edit/remove/undo forms, duplicate and conflict handling |
| `features/course` | Aula 0–9 page: import/update, per-lesson and total summary, generation with cost confirmation |
| `features/import` | TXT preview/fix/skip/commit (`import-draft.ts` holds the pure rules) |
| `features/study` | flashcard, feedback, rating, summary, `useStudySession` composable |
| `features/audio` | framework-free `PronunciationPlayer` (one MP3, 0.85 slow playback), voice selection, Vue controls, cost-confirmation and retry buttons |
| `features/settings` | reminder settings, Web Push subscription, „Dane aplikacji” (clear progress, clear words, delete lessons; each with a confirmation) |

## Data flow examples

**Import**: file bytes → `POST /import/preview` (decode, parse, duplicate check, audio
estimate; read-only) → user fixes/skips lines in the browser → `POST /import` with the final
pairs → server re-validates and writes entries, links, cards and review states in one
transaction and links existing recordings of the same text. No synthesis.

**Recordings**: course page → summary → „Wygeneruj brakujące nagrania” → confirmation →
`POST /courses/aula/audio/generate` imports old MP3 files, links existing recordings and
queues each missing text once → in-process worker → Azure → bytes + `READY` + links in one
transaction → `GET /audio/entries/:id` serves them.

**Typed word**: `POST /lessons/:n/items` saves the word and queues its recording in one
transaction → worker wakes → same path as above; the lesson page polls while it is pending.

**Answer**: `POST …/check` stores the answer and evaluation on the session item (state
`CHECKED`) → optional `…/override` → `POST …/grade` in one transaction: SM-2 update (if this
presentation counts), review event, item `GRADED`, correction re-queued, stage advance, version
bump, and the next question is returned.

## Design decisions

- **Server-owned session state.** Every step is persisted, so refresh, another device or a
  container restart resumes at exactly the same question (including a checked-but-ungraded
  answer).
- **Idempotency.** Grading locks the session row (`SELECT … FOR UPDATE`), returns the stored
  state if the item is already graded, rejects stale versions with `409` + current state, and
  `review_events.session_item_id` is unique as a last line of defence.
- **Shared vocabulary.** Identical pairs (NFC + whitespace normalised) are stored once and
  linked to lessons, so history is shared and the same card is never scheduled twice.
- **No extra queue service.** Synthesis jobs live in PostgreSQL and are claimed with
  `FOR UPDATE SKIP LOCKED` and an expiring lock.
- **Recordings in the database.** MP3 bytes are stored as BYTEA next to their key, so one
  `pg_dump` backs up everything and no writable file volume is needed.
- **Pay once per text.** One recording per normalised speech text; synthesis only after an
  explicit approval; uncertain outcomes are never resent automatically.
- **Calendar-day scheduling.** Due dates are `DATE`s in the user's time zone; events are
  stored as UTC timestamps.
