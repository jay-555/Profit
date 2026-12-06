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
# Capture existing order data before applying additive DDL.
snapshot() {
 p -Atc "SELECT 'orders:'||count(*)||':'||md5(coalesce(string_agg(to_jsonb(r)::text,',' ORDER BY id),'')) FROM public.restaurant_orders r UNION ALL SELECT 'items:'||count(*)||':'||md5(coalesce(string_agg(to_jsonb(r)::text,',' ORDER BY id),'')) FROM public.restaurant_order_items r"
}
snapshot > "$tmp/before"
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/kot_foundation.sql -f supabase/tests/kot_security_release_gate.sql
snapshot > "$tmp/after"
cmp "$tmp/before" "$tmp/after"
# Candidate is deliberately not replayable: duplicate application must fail atomically.
if p --single-transaction -f supabase/pending/kot_foundation.sql > "$tmp/replay.log" 2>&1; then
 echo 'Unexpected duplicate migration success'; exit 1
fi
grep -q 'already exists' "$tmp/replay.log"
p -f supabase/tests/kot_security_release_gate.sql
snapshot > "$tmp/replay-after"
cmp "$tmp/before" "$tmp/replay-after"
echo 'KOT candidate schema and security gate passed'
