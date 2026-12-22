# AGENTS.md

Guidance for anyone (human or coding agent) changing this repository.

## Purpose

A single-user web app for a Polish speaker learning Spanish on a computer and a phone: own
lessons, TXT import of Spanish–Polish pairs, two-direction flashcards, SM-2 based reviews,
pronunciation recordings (Azure Neural TTS stored in PostgreSQL, browser fallback), the
Aula Internacional Plus 1 course (units 0–9) as bundled lessons, and SSML export. The server
database is the only source of truth for progress on all devices.

## Foundations

- Frontend: Vue 3 Composition API, TypeScript strict, Vite (`apps/web`).
- Backend: Bun + Elysia, TypeScript strict, REST under `/api` (`apps/api`).
- Data: PostgreSQL + Prisma with versioned migrations (`apps/api/prisma`).
- Deployment: one image (API + built SPA) + PostgreSQL in Docker Compose.
- Learning, import and SSML export must work without Azure, paid APIs or language models.

## Structure

```
apps/api/src/modules/<feature>   routes → use cases → pure logic, grouped by feature
apps/api/src/platform            calendar, clock, db, HTTP helpers, static files, auth
apps/api/test/{unit,integration} bun test; integration tests need PostgreSQL
apps/web/src/features/<feature>  Vue components + composables per feature
apps/web/src/api                 typed API client
packages/shared/src              shared DTO types and constants only
docs/                            documentation (keep in sync with behaviour)
```

## Coding rules

- All code, identifiers, file names, tests, comments and technical docs in **English**. UI
  texts and API error messages shown to the user in **Polish**. Lesson content stays in its
  source languages.
- Routes handle transport and validation only; use cases coordinate writes; algorithms
  (SM-2, ranking, answer comparison, TXT parser, SSML generator, queue rules) stay free of
  Elysia, Prisma and file I/O.
- Keep the Azure client, job queue, MP3 storage and the Vue player separate.
- Small functions with short, unambiguous names. No god classes, giant components or
  catch-all services. No unjustified `any`; no copy-pasted logic.
- Comments only for non-obvious decisions or constraints.
- Inject the clock and randomness; never read the system date inside scheduling logic.
- Share in `packages/shared` only what both apps really use.
- Never expose `AZURE_SPEECH_KEY` (not in Vite env, logs, responses, images, the database or the repo).
- Azure is called only from the audio worker, only for jobs approved with „Wygeneruj brakujące nagrania” and for
  words the user typed in „Słówka” (saving such a word is the approval). Imports,
  previews, playback, SSML export, reports and tests must never synthesise. Never resend an
  `UNCERTAIN` job without the user's explicit consent; never replace a `READY` recording.
- Course data lives in `apps/api/prisma/course/*.txt` (see [docs/course.md](docs/course.md));
  keep units 0–9 only and pages inside each unit's range.

## Migrations

- Change `apps/api/prisma/schema.prisma`, then `bun run --cwd apps/api prisma:dev --name <change>`
  against a development database and commit the new migration folder.
- Never edit or delete an applied migration; add a new one. Production applies migrations
  with `prisma migrate deploy` on container start.
- Keep foreign keys, unique constraints and the due-day indexes; update
  [docs/database.md](docs/database.md).

## Testing

- `bun run typecheck` and `bun run test` must pass before merging.
- Unit tests: `apps/api/test/unit`, `apps/web/src/**/*.test.ts`.
- Integration tests (`apps/api/test/integration`) run against a real PostgreSQL given by
  `TEST_DATABASE_URL`; they truncate tables — never use a database with real data.
- Azure is always mocked (`test/support/fake-azure.ts`). Never use a real key in automated
  tests.
- Add or update tests with every behaviour change (parser, grading, scheduling, sessions,
  audio, SSML).

## Documentation

Behaviour changes must update the matching document in the same change:

- [README.md](README.md)
- [docs/architecture.md](docs/architecture.md)
- [docs/stack.md](docs/stack.md)
- [docs/database.md](docs/database.md)
- [docs/learning.md](docs/learning.md)
- [docs/import-and-ssml.md](docs/import-and-ssml.md)
- [docs/course.md](docs/course.md)
- [docs/audio.md](docs/audio.md)
- [docs/api.md](docs/api.md)
- [docs/deployment.md](docs/deployment.md)
