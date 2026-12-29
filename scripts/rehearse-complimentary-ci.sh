#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND EXISTS(SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='tenants' AND column_name='payment_other')")" == t ]]
applied() {
 p -Atc "SELECT to_regclass('public.restaurant_complimentary_bills') IS NOT NULL AND position('restaurant_complimentary_bills' IN pg_get_functiondef('public.session_payment_verified(uuid,uuid,bigint,boolean)'::regprocedure))>0"
}
[[ "$(applied)" == f ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# A failure part way leaves nothing behind.
if p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/complimentary_bills.sql -c 'SELECT 1/0' > "$tmp/failure.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/failure.log"
[[ "$(applied)" == f ]]
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/complimentary_bills.sql
# Running it again changes nothing.
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/complimentary_bills.sql
[[ "$(applied)" == t ]]
p -q -f supabase/tests/complimentary_bills_gate.sql
echo 'Complimentary bills candidate passed'
