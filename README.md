# Hiszpański — Spanish learning app for Polish speakers

Single-user web app (phone + desktop): create lessons, import your own Spanish–Polish pairs
from TXT, learn both directions, review on an SM-2 schedule, listen to Spanish pronunciation
(Azure Neural TTS recordings with browser fallback) and download lessons as SSML for Azure.
The interface is in Polish.

Stack: Vue 3 + Vite (TypeScript strict) · Bun + Elysia REST API · PostgreSQL + Prisma
migrations · one Docker image + PostgreSQL in Docker Compose.

## Szybki start (PL)

```bash
cp .env.example .env          # ustaw POSTGRES_PASSWORD (litery i cyfry)
docker compose up -d --build
```

Otwórz <http://localhost:3000>. „Dodaj lekcję” → w lekcji „Importuj TXT” (jedna para w wierszu:
`Buenos días - Dzień dobry`) → podgląd → „Zatwierdź import” → „Ucz się nowych par”.
Nagrania Azure: wpisz `AZURE_SPEECH_KEY` i `AZURE_SPEECH_REGION` w `.env`, `docker compose up -d`,
w lekcji „Uzupełnij brakujące nagrania”. SSML: w lekcji „Pobierz SSML (.txt)”.

## Quick start (EN)

Requirements: Docker with Compose v2 only.

1. `cp .env.example .env` and set `POSTGRES_PASSWORD`.
2. `docker compose up -d --build` — waits for PostgreSQL, applies migrations, starts the app.
3. Open <http://localhost:3000> (health: `/api/health`).

Phone access, HTTPS, Web Push, backups: [docs/deployment.md](docs/deployment.md).

## Documentation

- [AGENTS.md](AGENTS.md) — rules for contributors and coding agents
- [docs/architecture.md](docs/architecture.md) — modules, dependencies, data flow, decisions
- [docs/stack.md](docs/stack.md) — versions, requirements, developer commands
- [docs/database.md](docs/database.md) — data model, migrations, write consistency
- [docs/learning.md](docs/learning.md) — stages, grades, SM-2, ranking, resume rules
- [docs/import-and-ssml.md](docs/import-and-ssml.md) — TXT format, validation, SSML profiles
- [docs/audio.md](docs/audio.md) — Azure Speech, costs, queue, retries, fallback
- [docs/api.md](docs/api.md) — REST endpoints and errors
- [docs/deployment.md](docs/deployment.md) — Docker, phone, HTTPS, notifications, backups

## Development

```bash
bun install
export DATABASE_URL=postgresql://user:pass@localhost:5432/hiszpanski
bun run --cwd apps/api prisma:generate && bun run --cwd apps/api prisma:migrate
bun run dev:api   # :3000
bun run dev:web   # :5173 (proxies /api)
bun run typecheck && bun run test
```
