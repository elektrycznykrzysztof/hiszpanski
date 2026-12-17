# Stack, versions and developer commands

All versions are pinned exactly in the `package.json` files; `bun.lock` (Bun workspaces) is
committed and the Docker build uses `bun install --frozen-lockfile`.

| Component | Version | Where |
| --- | --- | --- |
| Bun (runtime, package manager, test runner) | 1.4.4 (`oven/bun:1.4.4`) | API, tooling, Docker |
| TypeScript | 5.9.3 (`strict`, `noUncheckedIndexedAccess`) | all packages |
| Elysia | 1.4.32 | `apps/api` |
| Prisma (CLI + client, `prisma-client` generator) | 7.10.1 | `apps/api` |
| @prisma/adapter-pg | 7.10.1 | `apps/api` |
| web-push | 4.0.0 | `apps/api` |
| Vue | 3.5.47 | `apps/web` |
| vue-router | 4.6.5 | `apps/web` |
| Vite | 8.4.4 / @vitejs/plugin-vue 6.1.1 | `apps/web` |
| vue-tsc | 3.4.2 | `apps/web` |
| PostgreSQL | 17 (`postgres:17-alpine`) in Compose; tests also pass on 16 | database |
| @xmldom/xmldom | 0.9.12 (tests only: independent XML parser) | `apps/api` |

No paid API or language model is required: learning, import and SSML export work without an
Azure key. Azure Speech is optional and only used to create MP3 recordings.

## Requirements

- Production: Docker Engine with Compose v2. Nothing else on the host.
- Development: Bun 1.4.x and a PostgreSQL 16+ instance (or the Compose `db` service with a
  temporary port mapping).

## Commands (run from the repository root unless noted)

```bash
bun install                          # install all workspaces
export DATABASE_URL=postgresql://user:pass@localhost:5432/hiszpanski

bun run --cwd apps/api prisma:generate   # generate the Prisma client (src/generated)
bun run --cwd apps/api prisma:migrate    # prisma migrate deploy
bun run --cwd apps/api prisma:dev        # prisma migrate dev (create a new migration)

bun run dev:api                      # API on :3000 (watch mode)
bun run dev:web                      # Vite on :5173, proxies /api to :3000

bun run typecheck                    # tsc (shared, api) + vue-tsc (web)
bun run test:unit                    # API + web unit tests (no database)
TEST_DATABASE_URL=postgresql://…/hiszpanski_test bun run test:integration
bun run test                         # everything
bun run build                        # Prisma client + production Vue build (apps/web/dist)
```

`TEST_DATABASE_URL` defaults to `postgresql://postgres@localhost:5433/hiszpanski_test`.
Integration tests apply migrations automatically and truncate tables between tests: never
point them at a database with real data.

## Environment variables

See [`.env.example`](../.env.example). API-only variables not used by Compose defaults:

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | – (required) | PostgreSQL connection string |
| `HOST` / `PORT` | `0.0.0.0` / `3000` | listen address |
| `WEB_DIST_PATH` | unset | serve the built SPA from this folder (set in Docker) |
| `AZURE_TTS_ENDPOINT` | unset | override the Azure URL, only for pointing at a local mock |
| `TTS_CONCURRENCY` | `2` | parallel synthesis requests |
| `TTS_TIMEOUT_MS` | `15000` | per-request timeout |
| `TTS_MAX_ATTEMPTS` | `5` | attempts before a job is marked failed |
| `TTS_RATE` | `1.0` | prosody rate of recordings (one per text) |
| `TTS_LEGACY_AUDIO_PATH` | `/data/audio` | read-only folder with MP3 files of version 1, imported on start |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | unset | enable Web Push |
| `AUTH_USERNAME` / `AUTH_PASSWORD` | unset | enable HTTP Basic auth for everything except `/api/health` |
