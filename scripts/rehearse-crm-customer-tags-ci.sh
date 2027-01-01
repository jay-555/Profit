#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND to_regclass('public.dining_sessions') IS NOT NULL AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='restaurant_customers' AND column_name='version')")" == t ]]
absent() {
 [[ "$(p -Atc "SELECT to_regclass('public.customer_tags') IS NULL AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='restaurant_customers' AND column_name='allergy_note')")" == t ]]
}
absent
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/crm_customer_tags.sql -c 'SELECT 1/0' > "$tmp/failure.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/failure.log"
absent
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/crm_customer_tags.sql
if p --single-transaction -f supabase/pending/crm_customer_tags.sql > "$tmp/replay.log" 2>&1; then exit 1; fi
grep -q 'already exists' "$tmp/replay.log"
p -q -f supabase/tests/crm_customer_tags_gate.sql
echo 'CRM customer tags candidate passed'
