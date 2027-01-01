#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND to_regclass('public.restaurant_bill_payments') IS NOT NULL AND to_regclass('public.restaurant_customers') IS NOT NULL")" == t ]]
absent() {
 [[ "$(p -Atc "SELECT to_regclass('public.restaurant_due_collections') IS NULL AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND ((table_name='restaurant_bill_payments' AND column_name IN ('tip_minor','due_customer_id')) OR (table_name='tenants' AND column_name='bill_dues_enabled')))")" == t ]]
}
absent
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# A failure part way leaves nothing behind.
if p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/bill_tips_and_dues.sql -c 'SELECT 1/0' > "$tmp/failure.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/failure.log"
absent
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/bill_tips_and_dues.sql
# Applying twice is refused by the guard.
if p --single-transaction -f supabase/pending/bill_tips_and_dues.sql > "$tmp/replay.log" 2>&1; then exit 1; fi
grep -q 'already exists' "$tmp/replay.log"
p -f supabase/tests/bill_tips_dues_gate.sql
echo 'Bill tips and dues candidate passed'
