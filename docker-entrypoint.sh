#!/bin/sh
# Applies pending Prisma migrations (waiting for PostgreSQL), then starts the app.
set -eu
cd /app/apps/api

attempt=1
until bunx prisma migrate deploy; do
  if [ "$attempt" -ge 30 ]; then
    echo "Database not reachable or migration failed after $attempt attempts" >&2
    exit 1
  fi
  echo "Waiting for the database (attempt $attempt)..." >&2
  attempt=$((attempt + 1))
  sleep 2
done

exec bun src/main.ts
