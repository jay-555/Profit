#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)")" == YES ]]
file=supabase/migrations/20261210000001_cashier_financial_permissions.sql
[[ "${1:-}" == "$file" ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
snapshot() {
 p -Atc "SELECT 'roles:'||md5(coalesce(string_agg(to_jsonb(r)::text,',' ORDER BY id),'')) FROM public.tenant_roles r UNION ALL SELECT 'overrides:'||md5(coalesce(string_agg(to_jsonb(o)::text,',' ORDER BY member_id,permission_key),'')) FROM public.tenant_permission_overrides o UNION ALL SELECT 'members:'||md5(coalesce(string_agg(to_jsonb(m)::text,',' ORDER BY id),'')) FROM public.tenant_members m ORDER BY 1"
}
reject() {
 snapshot > "$tmp/before"
 if p -1 -f "$file" > "$tmp/rejected.log" 2>&1; then echo 'Unsafe financial grant accepted'; exit 1; fi
 grep -q 'Dormant financial grants require explicit reconciliation' "$tmp/rejected.log"
 snapshot > "$tmp/after"
 cmp "$tmp/before" "$tmp/after"
 [[ "$(p -Atc "SELECT to_regprocedure('hospitality_private.add_owner_financial_permissions()') IS NULL")" == t ]]
}
p -c "INSERT INTO public.tenant_roles(tenant_id,role_key,label,permission_keys) VALUES ('10000000-0000-0000-0000-000000000910','dormant_fixture','Dormant fixture',ARRAY['billing:checkout'])"
reject
p -c "DELETE FROM public.tenant_roles WHERE tenant_id='10000000-0000-0000-0000-000000000910' AND role_key='dormant_fixture'"
p -c "INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed,expires_at) VALUES ('30000000-0000-0000-0000-000000000912','payments:collect',false,now()-interval '1 day')"
reject
p -c "DELETE FROM public.tenant_permission_overrides WHERE member_id='30000000-0000-0000-0000-000000000912' AND permission_key='payments:collect'"
snapshot > "$tmp/before"
if p -1 -f "$file" -c 'SELECT 1/0' > "$tmp/rollback.log" 2>&1; then exit 1; fi
grep -q 'division by zero' "$tmp/rollback.log"
snapshot > "$tmp/after"
cmp "$tmp/before" "$tmp/after"
[[ "$(p -Atc "SELECT to_regprocedure('hospitality_private.add_owner_financial_permissions()') IS NULL")" == t ]]
p -1 -f "$file"
echo 'Cashier populated upgrade and rejection rollback passed'
