#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND to_regclass('public.guest_order_requests') IS NOT NULL")" == t ]]
absent() {
 [[ "$(p -Atc "SELECT NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND column_name IN ('business_name','customer_gstin'))")" == t ]]
}
absent
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/customer_gstin.sql -c 'SELECT 1/0' > "$tmp/failure.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/failure.log"
absent
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/customer_gstin.sql
if p --single-transaction -f supabase/pending/customer_gstin.sql > "$tmp/replay.log" 2>&1; then exit 1; fi
grep -q 'already exists' "$tmp/replay.log"
p -q -f supabase/tests/customer_gstin_gate.sql
echo 'Customer GSTIN candidate passed'
