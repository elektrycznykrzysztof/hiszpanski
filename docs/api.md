# REST API

Base path `/api`, JSON unless stated. Types are defined in
[`packages/shared/src`](../packages/shared/src). Errors always look like:

```json
{ "error": { "code": "validation", "message": "Nieprawidłowe dane żądania", "details": null } }
```

| HTTP | `code` | When |
| --- | --- | --- |
| 400 | `validation` | malformed body/params, invalid reminder time or time zone |
| 404 | `not_found`, `audio_unavailable` | unknown lesson/session/item; recording not ready (client falls back to the browser voice) |
| 409 | `conflict` | stale session `version` or not the current card — `details` holds the current `SessionState` |
| 409 | `audio_unavailable` | generation while Azure synthesis is off, or for an own lesson without typed words |
| 413 | `payload_too_large` | file > 256 KB or > 2000 pairs |
| 422 | `invalid_encoding` | file is not UTF-8 |
| 422 | `import_invalid` | commit contains invalid pairs — `details: [{ lineNumber, reason }]` |
| 500 | `internal` | unexpected error (details only in server logs) |

Messages are Polish because the UI shows them directly.

## Health

`GET /api/health` → `200 {"status":"ok"}` or `503 {"status":"unavailable"}` (database check).
Not protected by Basic auth.

## Dashboard

`GET /api/dashboard` → `DashboardStats`

```json
{ "today": "2026-03-03", "overdue": 0, "dueToday": 8, "nextDueDay": "2026-03-09",
  "activeSession": { "id": 4, "kind": "LEARN", "lessonNumber": 1, "stage": 2 },
  "reminder": { "show": true, "message": "Pora na codzienną powtórkę — 8 kart czeka na Ciebie." } }
```

## Lessons

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/lessons` | – | `LessonSummary[]` |
| POST | `/lessons` | `{ "title": "Powitania" \| null }` | `201 LessonSummary` |
| GET | `/lessons/:number` | – | `LessonDetail` (active items in order + audio status) |
| POST | `/lessons/:number/items` | `{ "spanish", "polish", "requestId" }` | `201 LessonItemResult`; `200` with `restored: true` when a removed item came back |
| PUT | `/lessons/:number/items/:itemId` | `{ "spanish", "polish", "requestId", "expectedVersion" }` | `LessonItemResult` |
| DELETE | `/lessons/:number/items/:itemId` | – | `LessonItemResult` (item now removed) |
| POST | `/lessons/:number/items/:itemId/restore` | – | `LessonItemResult` („Cofnij”) |

Adding a word, or changing the Spanish text of a manual one, also queues its recording
(`audio: "pending"`) when Azure is configured.

Word-list items: both sides are required (`422 validation`), extra spaces are removed, accents
and punctuation are kept. A pair already active in the lesson gives `409 duplicate` with
`details.itemId`. A stale `expectedVersion` gives `409 conflict` with `details.current` (the
saved item). Repeating a request with the same `requestId` returns the saved result without a
second change. An item of another lesson is `404`. None of these calls contacts Azure.

```json
{ "number": 1, "title": "Powitania", "displayName": "Lekcja 1 — Powitania", "pairCount": 4,
  "newCardCount": 8, "createdAt": "2026-03-02T09:00:00.000Z",
  "source": null,
  "pairs": [{ "itemId": 1, "entryId": 1, "position": 1, "spanish": "Buenos días", "polish": "Dzień dobry", "sourcePage": null,
              "needsReview": false, "origin": "manual", "edited": false, "version": 0, "audio": "missing", "sharedWith": [] }],
  "audio": { "pairs": 4, "needsReview": 0, "utterances": 4, "ready": 0, "missing": 4, "missingCharacters": 61,
             "pending": 0, "uncertain": 0, "failed": 0, "reusedPairs": 0, "mode": "azure",
             "synthesisAvailable": true, "generationAllowed": false, "generation": { "pairs": 0, "…": "same counters, only texts the button covers" }, "pausedReason": null } }
```

## Import

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/lessons/:number/import/preview` | raw file bytes (`application/octet-stream`) | `ImportPreview` (no writes) |
| POST | `/lessons/:number/import` | `{ "pairs": [{ "lineNumber": 1, "spanish": "…", "polish": "…" }] }` | `ImportCommitResult` |

```json
{ "lines": [{ "lineNumber": 3, "raw": "sin separador", "spanish": "", "polish": "", "status": "error",
              "reason": "Brak separatora „ - ” otoczonego spacjami", "duplicateOf": null, "linkedLessons": [] }],
  "counts": { "valid": 4, "invalid": 1, "duplicate": 0 },
  "audio": { "uniqueTexts": 4, "readyRecordings": 1 } }
```

```json
{ "added": 4, "skippedDuplicates": 0, "linkedFromOtherLessons": 0 }
```

Imports never contact Azure.

```json
```

## SSML export

`GET /lessons/:number/ssml?profile=azure|custom` → `200 text/plain; charset=utf-8`,
`Content-Disposition: attachment; filename="1.txt"`, body is the SSML document only.
`404` for an empty lesson. See [import-and-ssml.md](import-and-ssml.md).

## Audio

| Method | Path | Response |
| --- | --- | --- |
| GET | `/audio/config` | `{ "mode": "azure", "synthesisAvailable": true, "browserFallback": true, "slowPlaybackRate": 0.85 }` |
| GET | `/audio/entries/:entryId` | stored MP3: `200`/`206 audio/mpeg` (Range, ETag) or `404 audio_unavailable` with `details.state` = `missing`\|`pending`\|`uncertain`\|`failed`\|`review`. Never synthesises. |
| GET | `/lessons/:number/audio` | `LessonAudioStatus` (stats as above) |
| POST | `/lessons/:number/audio/generate` | body `{ "confirmCost": true }` → `{ "queued": 53, "reused": 0 }`; course lessons, or typed words of an own lesson (`409` otherwise or without a key, `400` without consent) |
| POST | `/lessons/:number/audio/retry-uncertain` | body `{ "acceptRepeatCost": true }` → `{ "queued": 1, "reused": 0 }` |

## Course (Aula Internacional Plus 1, units 0–9)

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/courses/aula` | – | `CourseOverview`: units, per-lesson stats, `total` (shared texts once), voice, format, `pausedReason` |
| POST | `/courses/aula/import` | – | `CourseImportResult` `{ lessonsCreated, lessonsUpdated, pairs, entriesCreated, translationsUpdated, speechTextsUpdated, recordingsLinked }`; idempotent, never synthesises |
| POST | `/courses/aula/audio/generate` | `{ "confirmCost": true }` | `{ "queued", "reused" }` for all 44 course lessons at once |
| POST | `/courses/aula/audio/retry-uncertain` | `{ "acceptRepeatCost": true }` | `{ "queued", "reused" }` |

## Study sessions

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/lessons/:number/learn` | – | `SessionState` (resumes the lesson's active session if any) |
| POST | `/sessions/review` | – | `{ "session": SessionState \| null, "nextDueDay": "2026-03-09" \| null }` |
| POST | `/sessions/practice` | – | `{ "session": SessionState \| null }` |
| GET | `/sessions/active` | – | `{ "session": SessionState \| null }` |
| GET | `/sessions/:id` | – | `SessionState` |
| POST | `/sessions/:id/items/:itemId/check` | `{ "expectedVersion": 3, "answer": "veintiseis", "giveUp": false }` | `SessionState` |
| POST | `/sessions/:id/items/:itemId/override` | `{ "expectedVersion": 4 }` | `SessionState` |
| POST | `/sessions/:id/items/:itemId/grade` | `{ "expectedVersion": 4, "quality": 4 }` (0, 2, 3, 4, 5) | `SessionState` with the next question |

`check` and `grade` are idempotent per item: repeating them returns the stored state without
counting again.

```json
{ "id": 1, "kind": "LEARN", "lessonNumber": 1, "status": "ACTIVE", "stage": 2, "version": 12,
  "progress": { "answered": 6, "remaining": 3, "corrections": 1 },
  "current": { "itemId": 9, "cardId": 6, "entryId": 3, "direction": "PL_ES",
    "prompt": "Mam dwadzieścia trzy lata.", "lessonNumbers": [1], "kind": "PRIMARY", "stage": 2,
    "checked": { "verdict": "accent", "answer": "Tengo veintitres años.", "expected": "Tengo veintitrés años.",
      "matched": "Tengo veintitrés años.", "acceptedVariants": ["Tengo veintitrés años."],
      "suggestedQuality": 4, "overridden": false } },
  "summary": null, "dueRemaining": 0, "nextDueDay": "2026-03-03" }
```

When `status` is `COMPLETED`, `summary` contains
`firstAttempt`, `corrections`, `afterCorrections`, `hardest[]` and `upcoming[]`.

## Data (settings: „Dane aplikacji”)

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/data` | – | `DataSummary` `{ lessons, words, startedCards, answers }` |
| DELETE | `/data/progress` | `{ "confirm": true }` | `DataSummary` afterwards; lessons and words stay |
| DELETE | `/data/words` | `{ "confirm": true }` | `DataSummary` afterwards; lessons stay, empty and without progress |
| DELETE | `/data/lessons` | `{ "confirm": true, "numbers": [1, 2] }` | `DeleteLessonsResult` `{ lessons, words }`; unknown numbers are ignored |

Irreversible; without `confirm: true` they return `400` and change nothing. Recordings are kept.

## Reminders

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/reminders` | – | `ReminderSettings` |
| PUT | `/reminders` | `{ "enabled": true, "time": "19:00", "timeZone": "Europe/Warsaw" }` | `ReminderSettings` |
| POST | `/reminders/push` | browser `PushSubscription` JSON (`endpoint`, `keys.p256dh`, `keys.auth`) | `ReminderSettings`; `400` if VAPID is not configured |
| DELETE | `/reminders/push` | `{ "endpoint": "…" }` | `ReminderSettings` |

```json
{ "enabled": true, "time": "19:00", "timeZone": "Europe/Warsaw", "pushAvailable": true,
  "vapidPublicKey": "BN…", "pushSubscriptions": 1 }
```
