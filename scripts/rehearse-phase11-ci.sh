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
payment_absent() {
 [[ "$(p -Atc "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='restaurant_bill_payments' AND column_name='resulting_bill_version'")" == 0 ]]
}
payment_absent
# Seed legacy financial history within the same transaction as the rejected upgrade.
# The transaction must roll back both the fixture and all attempted DDL.
if p --single-transaction -f supabase/tests/legacy_payment_upgrade_seed.sql -f supabase/pending/payment_recording_foundation.sql > "$tmp/legacy-payment.log" 2>&1; then
 echo 'Unsafe legacy payment upgrade accepted'; exit 1
fi
grep -q 'Existing payment history requires explicit reconciliation' "$tmp/legacy-payment.log"
payment_absent
[[ "$(p -Atc "SELECT count(*) FROM public.restaurant_bill_payments")" == 0 ]]
[[ "$(p -Atc "SELECT count(*) FROM public.restaurant_bills WHERE bill_number='LEGACY-UPGRADE-FIXTURE'")" == 0 ]]
if p --single-transaction -f supabase/pending/payment_recording_foundation.sql -c 'SELECT 1/0' > "$tmp/payment-rollback.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/payment-rollback.log"
payment_absent
p --single-transaction -f supabase/pending/payment_recording_foundation.sql -f supabase/tests/billing_security_release_gate.sql
p -f supabase/tests/payment_recording_constraint_gate.sql
echo 'Payment recording candidate and constraint gate passed'

# Rehearse populated upgrade and rollback, then leave a clean installed stage.
p -c 'BEGIN' -f supabase/tests/session_billing_seed.sql -f supabase/pending/session_billing.sql -f supabase/tests/session_billing_gate.sql -c 'ROLLBACK'
[[ "$(p -Atc "SELECT to_regclass('public.restaurant_bill_orders') IS NULL AND NOT EXISTS(SELECT FROM public.restaurant_bills WHERE bill_number='WTR6-HISTORY')")" == t ]]
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/session_billing.sql -f supabase/pending/order_first_item_receipts.sql -f supabase/pending/order_round_dispatch_receipts.sql
echo 'Session billing storage and legacy upgrade passed'
