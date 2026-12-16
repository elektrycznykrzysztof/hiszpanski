# Deployment

## First start (Docker only)

```bash
cp .env.example .env
# edit .env: set POSTGRES_PASSWORD (letters and digits), optionally Azure / VAPID / auth
docker compose up -d --build
```

- `db` (PostgreSQL 17) starts first; the app waits for its health check.
- The app entrypoint runs `prisma migrate deploy` (retrying while the database starts), then
  starts the API, which also serves the web app.
- Open <http://localhost:3000>. Health: <http://localhost:3000/api/health>.
- Volumes: `hiszpanski_db-data` (database) and `hiszpanski_audio-data` (MP3, writable by the
  non-root `bun` user). The database port is **not** published to the host.
- No secrets are baked into the image: `.env` is read at runtime and is excluded by
  `.gitignore` and `.dockerignore`.

Useful commands:

```bash
docker compose ps
docker compose logs -f app
docker compose restart app          # restart, data kept
docker compose down                 # stop; volumes kept
docker compose down -v              # DANGER: deletes database and recordings
```

## Phone in a trusted network

By default the app listens on `127.0.0.1` only. To use it from a phone in the same trusted
Wi-Fi: set `APP_BIND=0.0.0.0` in `.env`, run `docker compose up -d`, allow port 3000 in the
host firewall, and open `http://<computer-LAN-IP>:3000` on the phone. Learning, import, SSML
download and recordings work over plain HTTP in a LAN; Web Push and service workers require
HTTPS (except on `localhost`).

## HTTPS and access protection

Do **not** expose the app outside a private network without HTTPS and authentication. Options:

1. Reverse proxy with automatic certificates, e.g. Caddy on the host:
   ```
   hiszpanski.example.com {
       basicauth { kris <bcrypt-hash from `caddy hash-password`> }
       reverse_proxy 127.0.0.1:3000
   }
   ```
   keep `APP_BIND=127.0.0.1` so only the proxy can reach the app.
2. Built-in Basic auth: set `AUTH_USERNAME` and `AUTH_PASSWORD` (everything except
   `/api/health` requires them). Use it only behind HTTPS, otherwise the password travels in
   clear text.
3. A private overlay network (e.g. Tailscale/WireGuard) with HTTPS certificates from it.

## Reminders and Web Push

- In-app reminder (always available): the home page shows a banner when cards are overdue or
  due today; after the configured time (default 19:00, `Europe/Warsaw`) it says it is time for
  the daily review. Configure in „Ustawienia”.
- Web Push (optional): requires HTTPS and VAPID keys.
  ```bash
  docker compose run --rm -w /app/apps/api --entrypoint bunx app web-push generate-vapid-keys
  ```
  Put the keys into `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`, set `VAPID_SUBJECT` to a
  `mailto:` address, `docker compose up -d`. In „Ustawienia” click „Włącz powiadomienia” on each
  device (the browser asks for permission). The server checks every minute; after the reminder
  time, if cards are due, each subscribed device gets at most one notification per local day.
  Expired subscriptions (HTTP 404/410) are removed; „Wyłącz powiadomienia” unsubscribes.
  On iPhone, Web Push works only for the app added to the home screen (iOS 16.4+).

## Updating

```bash
git pull
docker compose up -d --build     # new image; migrations run automatically on start
```

Back up first (below). Migrations are forward-only.

## Backup and restore

Back up the database **and** the recordings volume at the same time:

```bash
mkdir -p backup
docker compose exec -T db pg_dump -U hiszpanski -Fc hiszpanski > backup/db.dump
docker run --rm -v hiszpanski_audio-data:/data -v "$PWD/backup":/backup alpine \
  tar czf /backup/audio.tar.gz -C /data .
cp .env backup/env.txt   # contains secrets: store safely
```

Restore on another computer (Docker installed, repository cloned):

```bash
cp backup/env.txt .env
docker compose up -d db
docker compose exec -T db pg_restore -U hiszpanski -d hiszpanski --clean --if-exists < backup/db.dump
docker volume create hiszpanski_audio-data
docker run --rm -v hiszpanski_audio-data:/data -v "$PWD/backup":/backup alpine \
  sh -c "tar xzf /backup/audio.tar.gz -C /data && chown -R 1000:1000 /data"
docker compose up -d --build
```

The restored recordings are reused (no Azure calls). Missing ones can be recreated with
„Uzupełnij brakujące nagrania”.
