#!/usr/bin/env bash
# Applies all migrations to a throwaway PostgreSQL database and runs the API
# integration tests (*.pg.test.ts) against it. Same PG* env vars as db-test.sh.
set -euo pipefail

cd "$(dirname "$0")/.."
DB="${DB_INTEGRATION_NAME:-pet_agent_it}"
export PGHOST="${PGHOST:-localhost}" PGPORT="${PGPORT:-5432}" PGUSER="${PGUSER:-postgres}"

psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists ${DB};" -c "create database ${DB};"
run() { psql -v ON_ERROR_STOP=1 -q -X -o /dev/null -d "$DB" -f "$1"; }
run supabase/tests/00_bootstrap_stubs.sql
for f in supabase/migrations/*.sql; do run "$f"; done

export PG_INTEGRATION_URL="postgres://${PGUSER}:${PGPASSWORD:-}@${PGHOST}:${PGPORT}/${DB}"
# Files share one database and the task queue is global: run them one after another.
pnpm exec vitest run --no-file-parallelism apps/web/src/lib/api/*.pg.test.ts packages/agent/src/*.pg.test.ts
psql -q -d postgres -c "drop database if exists ${DB};"
