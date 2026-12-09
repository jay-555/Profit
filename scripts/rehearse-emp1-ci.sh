#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)")" == YES ]] || exit 1
[[ "$(p -Atc "SELECT to_regclass('public.staff_outlet_assignments') IS NOT NULL AND to_regclass('hospitality_private.staff_invitations') IS NULL")" == t ]] || exit 1
# Verify rollback before successful install on the existing populated baseline.
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
{ printf 'BEGIN;\n'; cat supabase/pending/staff_invitations.sql; printf '\nSELECT 1/0;\nCOMMIT;\n'; } > "$tmp"
if p -f "$tmp" > "$tmp.log" 2>&1; then rm -f "$tmp.log"; exit 1; fi
grep -q 'division by zero' "$tmp.log"
rm -f "$tmp.log"
[[ "$(p -Atc "SELECT to_regclass('hospitality_private.staff_invitations') IS NULL AND to_regclass('hospitality_private.staff_invitation_outlets') IS NULL AND to_regclass('hospitality_private.staff_member_details') IS NULL")" == t ]] || exit 1
before="$(p -Atc "SELECT md5(COALESCE(string_agg(row_to_json(m)::text,',' ORDER BY m.id),'')) FROM public.tenant_members m")"
p -1 -f supabase/pending/staff_invitations.sql
after="$(p -Atc "SELECT md5(COALESCE(string_agg(row_to_json(m)::text,',' ORDER BY m.id),'')) FROM public.tenant_members m")"
[[ "$before" == "$after" ]] || exit 1
p -f supabase/tests/employee_invitation_security_gate.sql
