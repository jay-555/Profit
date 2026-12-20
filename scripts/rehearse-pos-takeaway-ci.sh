#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND to_regclass('public.dining_sessions') IS NOT NULL AND to_regclass('public.restaurant_orders') IS NOT NULL AND to_regclass('public.restaurant_financial_corrections') IS NOT NULL")" == t ]]
absent() {
 [[ "$(p -Atc "SELECT to_regclass('public.restaurant_coupons') IS NULL AND to_regclass('public.takeaway_opening_operations') IS NULL AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='kind')")" == t ]]
}
absent
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/pos_takeaway_and_coupons.sql -c 'SELECT 1/0' > "$tmp/failure.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/failure.log"
absent
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/pos_takeaway_and_coupons.sql
[[ "$(p -Atc "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name IN ('kind','pickup_token')")" == 2 ]]
[[ "$(p -Atc "SELECT is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='table_id'")" == YES ]]
[[ "$(p -Atc "SELECT to_regclass('public.restaurant_coupons') IS NOT NULL AND to_regclass('public.takeaway_opening_operations') IS NOT NULL AND to_regclass('public.uq_open_takeaway_pickup_token') IS NOT NULL")" == t ]]
echo 'Takeaway and coupon candidate passed'
