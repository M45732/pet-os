#!/usr/bin/env bash
# Applies all migrations to a throwaway PostgreSQL database and runs supabase/tests/*.sql
# (ADR 0013). Needs psql and a server reachable via the usual PG* env vars
# (default: postgres@localhost:5432). The database name defaults to pet_agent_test.
set -euo pipefail

cd "$(dirname "$0")/.."
DB="${DB_TEST_NAME:-pet_agent_test}"
export PGHOST="${PGHOST:-localhost}" PGPORT="${PGPORT:-5432}" PGUSER="${PGUSER:-postgres}"

psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists ${DB};" -c "create database ${DB};"
run() { psql -v ON_ERROR_STOP=1 -q -X -o /dev/null -d "$DB" -f "$1"; }

run supabase/tests/00_bootstrap_stubs.sql
for f in supabase/migrations/*.sql; do
  echo "migrate: $f"
  run "$f"
done
for f in supabase/tests/[1-9]*.sql; do
  echo "test: $f"
  run "$f"
done
psql -q -d postgres -c "drop database if exists ${DB};"
