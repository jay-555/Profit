#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND to_regclass('public.restaurant_kot_tickets') IS NOT NULL")" == t ]]
absent() {
 [[ "$(p -Atc "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('restaurant_bills','restaurant_bill_lines','restaurant_bill_tax_components','restaurant_bill_payments','restaurant_bill_events','restaurant_bill_sequences')")" == 0 ]]
}
absent
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/billing_foundation.sql -c 'SELECT 1/0' > "$tmp/failure.log" 2>&1; then exit 1; fi
cat "$tmp/failure.log"
grep -q 'division by zero' "$tmp/failure.log"
absent
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/billing_foundation.sql -f supabase/tests/billing_security_release_gate.sql
if p --single-transaction -f supabase/pending/billing_foundation.sql > "$tmp/replay.log" 2>&1; then exit 1; fi
grep -q 'already exists' "$tmp/replay.log"
p -f supabase/tests/billing_security_release_gate.sql
p -f supabase/tests/billing_constraint_gate.sql
echo 'Billing candidate and security gate passed'
