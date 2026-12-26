#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customer_tags' AND column_name='discount_kind')")" == t ]]
absent() {
 [[ "$(p -Atc "SELECT to_regclass('public.customer_loyalty_entries') IS NULL AND to_regproc('hospitality_private.protect_customer_loyalty_entries') IS NULL AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='tenants' AND column_name LIKE 'loyalty_%')")" == t ]]
}
absent
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/customer_loyalty.sql -c 'SELECT 1/0' > "$tmp/failure.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/failure.log"
absent
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/customer_loyalty.sql
if p --single-transaction -f supabase/pending/customer_loyalty.sql > "$tmp/replay.log" 2>&1; then exit 1; fi
grep -q 'already exists' "$tmp/replay.log"
p -q -f supabase/tests/customer_loyalty_gate.sql
echo 'Customer loyalty candidate passed'
