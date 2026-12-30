#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'")" == 0 ]] || exit 1
p <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb DEFAULT '{}'::jsonb,email_confirmed_at timestamptz,encrypted_password text,created_at timestamptz DEFAULT now());
CREATE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $function$
  SELECT (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid
$function$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
GRANT USAGE ON SCHEMA auth TO authenticated;
ALTER DATABASE postgres SET hospitalityos.disposable = 'YES';
SQL
python3 scripts/validate-migration-versions.py
for file in supabase/migrations/*.sql; do
  if [[ "$file" == *20261207063200_tenant_role_permissions.sql ]]; then
    p -f supabase/tests/permissions_upgrade_seed.sql
  fi
  if [[ "$file" == *20261210000001_cashier_financial_permissions.sql ]]; then
    bash scripts/rehearse-cashier-upgrade-ci.sh "$file"
  else
    p -1 -f "$file"
  fi
done
p -f supabase/tests/permissions_upgrade_gate.sql
p -f supabase/tests/restaurant_roles_activation_gate.sql
# Explicitly model the inventory read grant in the disposable Supabase substitute.
p -c 'GRANT SELECT ON public.inventory_items TO authenticated'
p -f supabase/tests/tenant_role_permissions_gate.sql
p -f supabase/tests/manager_staff_register_gate.sql
p -f supabase/tests/manager_can_settle_gate.sql
p -f supabase/tests/bill_rules_gate.sql
p -f supabase/tests/open_price_gate.sql
p -f supabase/tests/receipt_layout_gate.sql
p -f supabase/tests/outlet_favourites_gate.sql
p -f supabase/tests/employee_codes_gate.sql
p -f supabase/tests/shared_till_gate.sql
p -f supabase/tests/admin_feature_access_gate.sql
p -f supabase/tests/audit_log_gate.sql
p -f supabase/tests/audit_settings_gate.sql
p -f supabase/tests/audit_seal_gate.sql
p -f supabase/tests/menu_extras_gate.sql
p -f supabase/tests/menu_order_prices_gate.sql
bash scripts/rehearse-populated-dining-ci.sh
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
python3 scripts/build-phase9-migration-package.py > "$tmp/package.sql"
python3 scripts/build-phase9-migration-package.py > "$tmp/repeat.sql"
cmp "$tmp/package.sql" "$tmp/repeat.sql"
sed '$d' "$tmp/package.sql" > "$tmp/failure.sql"
printf '\nSELECT 1/0;\nCOMMIT;\n' >> "$tmp/failure.sql"
if p -f "$tmp/failure.sql" > "$tmp/failure.log" 2>&1; then echo "Expected rollback failure"; exit 1; fi
cat "$tmp/failure.log"
grep -q 'division by zero' "$tmp/failure.log"
[[ "$(p -Atc "SELECT to_regclass('public.live_dining_tables') IS NULL AND to_regclass('public.restaurant_orders') IS NULL")" == t ]]
p -f "$tmp/package.sql"
p -f supabase/tests/staff_catalog_security_gate.sql
p -f supabase/tests/order_security_release_gate.sql
p -f supabase/tests/dining_customer_security_gate.sql
p -f supabase/tests/waiter_opening_operations_gate.sql
p <<'SQL'
INSERT INTO auth.users(id,email) VALUES ('20000000-0000-0000-0000-000000000001','fixture@example.invalid');
INSERT INTO public.tenants(id,name,slug) VALUES ('10000000-0000-0000-0000-000000000001','Fixture','fixture');
INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','owner');
SQL
p -f supabase/tests/waiter_opening_receipt_constraints_gate.sql
