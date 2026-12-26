#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Only a dedicated, already initialized local disposable Supabase database.
# No remote URLs, credentials from application config, or production access.
[[ "${HOS_ORDER_TEST_DISPOSABLE:-}" == YES ]] || { echo "Set HOS_ORDER_TEST_DISPOSABLE=YES only for a disposable local database." >&2; exit 1; }
: "${HOS_ORDER_TEST_TENANT:?Set disposable tenant UUID}"
: "${HOS_ORDER_TEST_OWNER:?Set disposable owner UUID}"
uuid='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
[[ "$HOS_ORDER_TEST_TENANT" =~ $uuid && "$HOS_ORDER_TEST_OWNER" =~ $uuid ]] || exit 1
command -v psql >/dev/null
command -v dotnet >/dev/null
# Fixed local Supabase default endpoint; ignore inherited connection overrides.
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSWORD PGSSLMODE
export PGPASSWORD=postgres
export HOS_ORDER_TEST_CONNECTION='Host=127.0.0.1;Port=54322;Database=postgres;Username=postgres;Password=postgres;SSL Mode=Disable'
psql_local() { psql -X -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
# Require a dedicated marker, created manually on the disposable instance only.
[[ "$(psql_local -Atc "SELECT current_setting('hospitalityos.disposable', true)")" == YES ]] || { echo "Disposable database marker missing." >&2; exit 1; }
[[ "$(psql_local -Atc "SELECT count(*) FROM public.tenant_members m JOIN public.tenants t ON t.id=m.tenant_id WHERE m.tenant_id='$HOS_ORDER_TEST_TENANT' AND m.user_id='$HOS_ORDER_TEST_OWNER' AND m.role='owner' AND m.is_active AND t.is_active")" == 1 ]] || { echo "Active test owner missing." >&2; exit 1; }
psql_local -f supabase/tests/order_security_release_gate.sql
dotnet test backend/HospitalityOS.sln --filter FullyQualifiedName~OrderTransactionIntegrationTests --logger 'trx;LogFileName=orders-disposable.trx'
