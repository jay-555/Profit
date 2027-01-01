#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND to_regclass('public.restaurant_due_collections') IS NOT NULL")" == t ]]
columns() {
 p -Atc "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND ((table_name='restaurant_bill_payments' AND column_name='payment_note') OR (table_name='tenants' AND column_name='payment_other'))"
}
[[ "$(columns)" == 0 ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# A failure part way leaves nothing behind.
if p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/other_payment_and_tips.sql -c 'SELECT 1/0' > "$tmp/failure.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/failure.log"
[[ "$(columns)" == 0 ]]
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/other_payment_and_tips.sql
# Running it again changes nothing.
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/other_payment_and_tips.sql
[[ "$(columns)" == 2 ]]
p -q -f supabase/tests/other_payment_and_tips_gate.sql
echo 'Other payment and tips candidate passed'
