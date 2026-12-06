#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND to_regclass('public.restaurant_orders') IS NOT NULL")" == t ]]
absent() {
 [[ "$(p -Atc "SELECT to_regclass('public.restaurant_kot_tickets') IS NULL AND to_regclass('public.restaurant_kot_lines') IS NULL AND to_regclass('public.restaurant_kot_events') IS NULL AND NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.restaurant_order_items'::regclass AND conname='uq_kot_order_item_scope')")" == t ]]
}
absent
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
{ printf 'BEGIN;\nSET LOCAL lock_timeout=\x275s\x27;\n'; cat supabase/pending/kot_foundation.sql; printf '\nSELECT 1/0;\nCOMMIT;\n'; } > "$tmp/failure.sql"
if p -f "$tmp/failure.sql" > "$tmp/failure.log" 2>&1; then echo 'Expected rollback failure'; exit 1; fi
cat "$tmp/failure.log"
grep -q 'division by zero' "$tmp/failure.log"
absent
p --single-transaction -f supabase/pending/kot_foundation.sql -f supabase/tests/kot_security_release_gate.sql
echo 'KOT candidate schema and security gate passed'
