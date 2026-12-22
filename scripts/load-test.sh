#!/usr/bin/env bash
# Scaling test (phase 9, docs/SCALING.md): applies all migrations to a throwaway
# PostgreSQL database and runs scripts/load-test.mjs against the real SQL functions.
# Same PG* env vars as db-test.sh. Sizes: LOAD_USERS (default 500), LOAD_WORKERS (8),
# LOAD_CONCURRENCY (20).
set -euo pipefail

cd "$(dirname "$0")/.."
DB="${DB_LOAD_NAME:-pet_agent_load}"
export PGHOST="${PGHOST:-localhost}" PGPORT="${PGPORT:-5432}" PGUSER="${PGUSER:-postgres}"

psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists ${DB};" -c "create database ${DB};"
run() { psql -v ON_ERROR_STOP=1 -q -X -o /dev/null -d "$DB" -f "$1"; }
run supabase/tests/00_bootstrap_stubs.sql
for f in supabase/migrations/*.sql; do run "$f"; done

export LOAD_URL="postgres://${PGUSER}:${PGPASSWORD:-}@${PGHOST}:${PGPORT}/${DB}"
node scripts/load-test.mjs
psql -q -d postgres -c "drop database if exists ${DB};"
