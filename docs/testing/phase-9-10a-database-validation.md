# Phase 9.10a — disposable database validation

Use a fresh isolated local Supabase instance, never a tunnel or forwarded remote database. The runner assumes the default local PostgreSQL port 54322 and default local postgres credentials. It does not provision or reset databases.

## Candidate preparation

Apply baseline migrations in reviewed dependency order. The two files with prefix 20261205000003 are a known migration-version collision; resolve the version history in a separate reviewed change before relying on an automated migration runner. Do not rename already-applied migrations blindly.

Review and apply pending candidates only on the disposable instance: restaurant_role_integration, staff_outlet_assignments, dining_outlet_integrity, live_dining_foundation, dining_session_table_assignments, outlet_variant_overrides, outlet_modifier_overrides, order_foundation. This is a proposed dependency order, not executed evidence. Apply each atomically; the override files already contain BEGIN/COMMIT. Stop on any error. Seed a synthetic active tenant and owner through the local auth/membership setup.

On the dedicated disposable database only, set the marker with SQL:
```sql
ALTER DATABASE postgres SET hospitalityos.disposable = 'YES';
```
Reconnect before running. The marker is a guard, not proof of isolation.

From repository root (Git Bash or Linux):
```bash
export HOS_ORDER_TEST_DISPOSABLE=YES
export HOS_ORDER_TEST_TENANT=<synthetic-tenant-uuid>
export HOS_ORDER_TEST_OWNER=<synthetic-owner-uuid>
bash scripts/validate-orders-db.sh
```
Replace placeholders before executing. Requires psql and .NET 8. The runner checks the marker and active owner, runs the read-only order grants/RLS gate and opts into the existing lifecycle integration fixture. Review TRX: require the lifecycle test actually executed and passed, not skipped or absent. Retain SQL output and migration logs; discard the local instance after testing.

No database was provisioned, migrated or tested in this PR. HTTP/hub and browser gates remain separate. Keep flags disabled.
