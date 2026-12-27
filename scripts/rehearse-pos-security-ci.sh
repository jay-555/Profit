#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)")" == YES ]]
p -f supabase/tests/security_release_gate.sql
p -f supabase/tests/pos_backend_only_security_gate.sql
p -q -f supabase/tests/audit_money_gate.sql
p -q -f supabase/tests/app_login_gate.sql
before="$(p -Atc "SELECT to_jsonb(p)::text FROM pg_proc p WHERE oid='public.prevent_inventory_movements_mutation()'::regprocedure")"
p -c 'BEGIN' -f supabase/audit/inventory-trigger-hardening-candidate.sql -f supabase/tests/inventory_trigger_hardening_gate.sql -c 'ROLLBACK'
after="$(p -Atc "SELECT to_jsonb(p)::text FROM pg_proc p WHERE oid='public.prevent_inventory_movements_mutation()'::regprocedure")"
[[ "$before" == "$after" ]]
echo 'Backend-only security and inventory hardening rollback passed'
# The integration tests and the browser run after this use the app's limited login, as the live app does.
p -q -c "ALTER ROLE hospitalityos_app LOGIN PASSWORD 'postgres'"
