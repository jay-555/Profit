# Phase 9.11d — Staff and catalog dependency reconciliation

Base: merged PR #129 (8c266d09641b0ae34e0bee0e80daaeef234d678a). Hosted read-only audit of BhookDesk zrewafkyzkcprytihcpv. No hosted changes.

## Findings
- All three dependency tables absent: staff_outlet_assignments, outlet_variant_overrides, outlet_modifier_overrides.
- tenant_members has UUID id and tenant_id, existing role constraint owner/admin/staff/viewer; one owner and one staff membership.
- outlets already has uq_live_outlet_tenant UNIQUE(id,tenant_id). Reuse this key rather than add redundant uq_outlets_id_tenant. Staff candidate now depends on live foundation.
- menu_item_variants and modifier_options have UUID id and tenant_id, numeric price, boolean is_available. Both parent-tenant mismatch queries returned zero; existing parent foreign keys are single-column, so future cross-tenant parent integrity remains a separate review.
- Membership policies include owner/admin insert/update/delete and platform-admin ALL, plus tenant member SELECT. Effective table mutation privilege check returned true for anon and authenticated (at least one of INSERT/UPDATE/DELETE/TRUNCATE); column INSERT/UPDATE check returned false. Do not infer actual RLS bypass from grants alone.
- Role candidate revokes client writes and expands allowed database roles; application reserved-role denial must remain. Before promotion, verify backend and platform-admin membership writers, effective grants including inherited and column grants, and direct client/RPC consumers. Existing platform-admin ALL policy is not removed by candidate; revoked write grants must be verified and policy behavior reviewed.

## Candidate changes
Staff candidate reuses live outlet key. Variant and modifier candidates no longer contain nested BEGIN/COMMIT; execute each through transactional migration runner. Existing composite scope FKs, nonnegative price checks, RLS and revoked client grants retained. No automatic migration promotion in this checkpoint.

## Order and catalog validation
In isolated DB: create two tenants/outlets, prove cross-tenant staff assignments and overrides rejected; duplicate keys rejected; negative override rejected; null price inherits base; zero override accepted; unavailable override blocks ordering; no override inherits base; confirm revalidates current availability and price; historical confirmed snapshots remain unchanged. Check variant and modifier independently. Coordinate all catalog writers with order confirmation locks before activation.

Run supabase/tests/staff_catalog_security_gate.sql after all four candidates, with psql ON_ERROR_STOP enabled. It checks effective table/column privileges, RLS, absence of policies on backend-only tables and catalog parent mismatch. It is a read-only gate, not a substitute for runtime auth or foreign-key mutation tests.

## Promotion order
Live foundation (9.11c), role integration after writer review, staff assignments, variant overrides, modifier overrides, order foundation after ADR. Allocate unique migration versions in 9.11f. Verify clean/upgrade paths in 9.11g; hosted rollout only in 9.11h. No runtime test or security gate executed here because dependencies are absent and no isolated database provisioned. Keep flags off.
