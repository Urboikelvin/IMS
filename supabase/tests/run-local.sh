#!/usr/bin/env bash
# Applies every migration to a THROWAWAY PostgreSQL, then runs the database
# self-test and the tenant-isolation tests. Touches no Supabase project.
#
#   PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres bash supabase/tests/run-local.sh
#
# Needs: psql, python3, and a PostgreSQL you can create a database on.
set -euo pipefail
cd "$(dirname "$0")/../.."          # repo root
DB="${KAYA_TEST_DB:-kaya_ci}"
psqlq() { psql -v ON_ERROR_STOP=1 -q "$@"; }

echo "== Creating scratch database $DB"
psqlq -d postgres -c "drop database if exists $DB" -c "create database $DB" 2>/dev/null

echo "== Supabase stand-in"
psqlq -d "$DB" -f supabase/tests/local/supabase_stub.sql 2>&1 | grep -v NOTICE || true

echo "== Applying migrations in order"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
for f in $(ls supabase/migrations/*.sql | sort); do
  # pg_net is a Supabase-only extension; the stand-in provides net.http_post instead.
  sed 's/^create extension if not exists pg_net;//' "$f" > "$tmp/$(basename "$f")"
  psqlq -d "$DB" -f "$tmp/$(basename "$f")" >/dev/null 2>"$tmp/err" || { echo "FAILED: $f"; cat "$tmp/err"; exit 1; }
  echo "  ok  $(basename "$f")"
done

echo "== Database self-test (it ends in a deliberate error that carries the verdict)"
psqlq -d "$DB" -c "insert into auth.users (email) values ('selftest@example.com')" >/dev/null
verdict="$(psql -d "$DB" -f supabase/tests/staging_selftest.sql 2>&1 | grep -E 'SELF-TEST|^- ' || true)"
echo "$verdict"
echo "$verdict" | grep -q 'SELF-TEST PASSED' || { echo "Self-test did not pass."; exit 1; }

echo "== Tenant-isolation tests"
psqlq -d "$DB" -f supabase/tests/isolation/setup.sql
python3 supabase/tests/isolation/run.py "$DB"
echo "== All database checks passed."
