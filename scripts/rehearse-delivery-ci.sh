#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='service_mode') AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='restaurant_orders' AND column_name='order_type')")" == t ]]
absent() {
 [[ "$(p -Atc "SELECT NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='delivery_address')")" == t ]]
}
absent
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/delivery_orders.sql -c 'SELECT 1/0' > "$tmp/failure.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/failure.log"
absent
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/delivery_orders.sql
[[ "$(p -Atc "SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='delivery_address')")" == t ]]
p -q -f supabase/tests/delivery_orders_gate.sql
echo 'Delivery orders candidate passed'
