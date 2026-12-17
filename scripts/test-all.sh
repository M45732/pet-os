#!/usr/bin/env bash
# Runs every mandatory local test suite (MASTER_PROMPT 0.8).
# DB tests run when a PostgreSQL server is reachable (see docs/TESTING.md); otherwise they are
# reported as skipped and the script still fails if any other suite fails.
set -euo pipefail

cd "$(dirname "$0")/.."

pnpm format:check
pnpm lint
pnpm typecheck
pnpm test:coverage
pnpm check:cycles

export PGHOST="${PGHOST:-localhost}" PGPORT="${PGPORT:-5432}" PGUSER="${PGUSER:-postgres}"
if command -v psql >/dev/null && psql -q -d postgres -c 'select 1' >/dev/null 2>&1; then
  pnpm db:test
else
  echo "test:all: SKIPPED db:test (no PostgreSQL reachable at ${PGHOST}:${PGPORT}); CI runs it."
fi
