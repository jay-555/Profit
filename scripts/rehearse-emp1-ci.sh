#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$GITHUB_ACTIONS" == true && "$PGHOST" == 127.0.0.1 && "$PGPORT" == 54322 && "$PGDATABASE" == postgres && "$PGUSER" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)")" == YES ]] || exit 1
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
absent() {
 [[ "$(p -Atc "SELECT to_regclass('hospitality_private.staff_invitations') IS NULL AND to_regclass('hospitality_private.staff_invitation_outlets') IS NULL AND to_regclass('hospitality_private.staff_member_details') IS NULL")" == t ]]
}
snapshot() {
 p -Atc "SELECT 'members:'||count(*)||':'||md5(coalesce(string_agg(to_jsonb(r)::text,',' ORDER BY id),'')) FROM public.tenant_members r
 UNION ALL SELECT 'roles:'||count(*)||':'||md5(coalesce(string_agg(to_jsonb(r)::text,',' ORDER BY id),'')) FROM public.tenant_roles r
 UNION ALL SELECT 'assignments:'||count(*)||':'||md5(coalesce(string_agg(to_jsonb(r)::text,',' ORDER BY member_id,outlet_id),'')) FROM public.staff_outlet_assignments r
 UNION ALL SELECT 'audit:'||count(*)||':'||md5(coalesce(string_agg(to_jsonb(r)::text,',' ORDER BY id),'')) FROM public.tenant_role_audit r"
}
absent
# Populate an existing staff membership and assignment before applying the additive schema.
p <<'SQL'
INSERT INTO auth.users(id,email) VALUES ('e6000000-0000-4000-8000-000000000001','emp6-existing@example.invalid');
INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES ('10000000-0000-0000-0000-000000000001','e6000000-0000-4000-8000-000000000001','staff');
INSERT INTO public.outlets(id,tenant_id,name) VALUES ('e6000000-0000-4000-8000-000000000002','10000000-0000-0000-0000-000000000001','EMP6 existing outlet');
INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id)
SELECT tenant_id,id,'e6000000-0000-4000-8000-000000000002' FROM public.tenant_members WHERE user_id='e6000000-0000-4000-8000-000000000001';
SQL
snapshot > "$tmp/before"
python3 scripts/build-employee-migration-package.py > "$tmp/package.sql"
python3 scripts/build-employee-migration-package.py > "$tmp/repeat.sql"
cmp "$tmp/package.sql" "$tmp/repeat.sql"
sed '$d' "$tmp/package.sql" > "$tmp/failure.sql"
printf '\nSELECT 1/0;\nCOMMIT;\n' >> "$tmp/failure.sql"
if p -f "$tmp/failure.sql" > "$tmp/failure.log" 2>&1; then echo 'Expected rollback failure'; exit 1; fi
grep -q 'division by zero' "$tmp/failure.log"
absent
snapshot > "$tmp/rollback"
cmp "$tmp/before" "$tmp/rollback"
p -f "$tmp/package.sql"
snapshot > "$tmp/after"
cmp "$tmp/before" "$tmp/after"
if p -f "$tmp/package.sql" > "$tmp/replay.log" 2>&1; then echo 'Unexpected duplicate migration success'; exit 1; fi
grep -q 'Employee schema already exists or is partial' "$tmp/replay.log"
p -f supabase/tests/employee_invitation_security_gate.sql
snapshot > "$tmp/replay-after"
cmp "$tmp/before" "$tmp/replay-after"
# Remove only the dedicated fixture before other integration suites.
p <<'SQL'
DELETE FROM public.tenant_members WHERE user_id='e6000000-0000-4000-8000-000000000001';
DELETE FROM public.outlets WHERE id='e6000000-0000-4000-8000-000000000002';
DELETE FROM auth.users WHERE id='e6000000-0000-4000-8000-000000000001';
SQL
echo 'Employee candidate rollback, populated upgrade, replay refusal and security gate passed'
