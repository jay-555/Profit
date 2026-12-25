#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND to_regclass('public.restaurant_channel_orders') IS NOT NULL")" == t ]]
absent() {
 [[ "$(p -Atc "SELECT to_regclass('public.outlet_qr_settings') IS NULL AND to_regclass('public.guest_order_requests') IS NULL")" == t ]]
}
absent
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/qr_ordering.sql -c 'SELECT 1/0' > "$tmp/failure.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/failure.log"
absent
p --single-transaction -c "SET LOCAL lock_timeout='5s'" -f supabase/pending/qr_ordering.sql
[[ "$(p -Atc "SELECT to_regclass('public.guest_order_requests') IS NOT NULL")" == t ]]
p -q -f supabase/tests/qr_ordering_gate.sql
echo 'QR ordering candidate passed'
