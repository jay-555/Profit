"""Build deterministic disposable employee migration rehearsal SQL; never connect."""
import hashlib
from pathlib import Path
import re

root = Path(__file__).resolve().parents[1] / "supabase"
candidate = root / "pending" / "staff_invitations.sql"
data = candidate.read_bytes()
sql = data.decode("utf-8")
if re.search(r"(?im)^\s*(BEGIN|COMMIT|ROLLBACK)\s*;", sql):
    raise SystemExit("Unexpected candidate transaction boundary")
print(r"""\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $preflight$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES'
    THEN RAISE EXCEPTION 'Dedicated disposable database required'; END IF;
    IF to_regclass('public.tenant_roles') IS NULL
       OR to_regclass('public.tenant_role_audit') IS NULL
       OR to_regclass('public.staff_outlet_assignments') IS NULL
       OR to_regclass('public.tenant_members') IS NULL
       OR to_regclass('public.outlets') IS NULL
       OR to_regclass('auth.users') IS NULL
    THEN RAISE EXCEPTION 'Employee migration prerequisites missing'; END IF;
    IF to_regclass('hospitality_private.staff_invitations') IS NOT NULL
       OR to_regclass('hospitality_private.staff_invitation_outlets') IS NOT NULL
       OR to_regclass('hospitality_private.staff_member_details') IS NOT NULL
    THEN RAISE EXCEPTION 'Employee schema already exists or is partial; reconcile before applying'; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='auth.users'::regclass AND attname='email_confirmed_at' AND NOT attisdropped)
       OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='auth.users'::regclass AND attname='encrypted_password' AND NOT attisdropped)
    THEN RAISE EXCEPTION 'Required Auth columns missing'; END IF;
END
$preflight$;
""")
print("-- staff_invitations.sql sha256=" + hashlib.sha256(data).hexdigest())
print(sql)
print("COMMIT;")
