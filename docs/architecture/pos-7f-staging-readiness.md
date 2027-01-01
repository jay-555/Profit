# POS-7F.4 — Staging readiness (2026-12-10)

## Decision: NO GO for hosted migration or feature activation
Read-only audit of the existing BhookDesk project (PostgreSQL 17, Mumbai, healthy). This is the known hosted project; independent staging isolation has not been established. No database changes, history repair, grants, settings changes or feature activation. CI at b6e0126: all five checks passed.

## Observed drift
- Supabase migration list empty; alternate public.app_schema_migrations contains 14 entries: 12 matching repository version/name pairs plus 20261207000001_order_management_v1 and 20261208000002_restaurant_staff_roles absent from current repository migration inventory. No content checksums in alternate ledger. Cashier financial migration not recorded. Do not mark versions applied solely by name.
- Dining integrity scoped constraints, live dining and assignments exist; inspected five constraints validated with matching definitions. Both legacy single-table and active assignment unique indexes exist. Cutover not completed. Four sessions (three open, one closed) and four assignments; zero open sessions lacking a scoped active assignment. This is not full lifecycle reconciliation.
- Legacy orders (2), order_items (3), kot_tickets (2), order_payments (0) exist. New restaurant order/KOT/billing/payment tables, customer tables, outlet variant/modifier overrides and private employee invitation tables absent from inspected catalog. Legacy payments have no tender/replay columns. Do not delete, rename or silently map legacy rows. Even zero payments does not authorize activation.
- No dormant financial keys in role rows or overrides at inspection; one system owner role. Recheck under migration lock.
- All inspected public tables had RLS enabled. Existing live dining, assignment and role/override/audit tables lack policies and direct anon/authenticated table grants by design. Legacy operational tables have client grants and tenant-wide/fixed-role policies, incompatible with new outlet/effective-permission contract. Review legacy consumers and plan archive/cutover before revocation. Do not assert cross-tenant exploit from these observations.
- Security advisor: 8 no-policy informational findings, mutable search_path on prevent_inventory_movements_mutation, 6 public SECURITY DEFINER routines executable by anon and authenticated, leaked password protection disabled. Review helpers against legitimate policy/trigger dependencies; no blanket revokes. See https://supabase.com/docs/guides/database/database-linter and https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection.

## Required release work
1. Establish isolated staging or verified backup/restore target; capture catalog definitions, migration provenance and rollback plan.
2. Reconcile alternate history and two hosted-only versions against original SQL, compare complete catalog, not just names. Preserve legacy order/KOT records and active sessions; decide explicit migration/archive mapping with business approval.
3. Rehearse populated assignment backfill/cutover and legacy data preservation on disposable clone. Freeze old writers before cutover; compare row counts and state. Review all legacy RLS/grants and security definer consumers.
4. Generate and review ordered versioned candidates only after reconciliation; apply only after explicit approval and a tested restore plan. Repeat catalog/security checks, HTTP/real-device/receipt tests and smoke checks before enabling flags.
5. Keep release blocked until hosted provenance, security and operational compatibility are certified.

Reusable read-only catalog query: supabase/audit/pos-staging-readiness.sql. It deliberately reports missing objects and security metadata, not data rows. Separate aggregate counts and history inspection were performed read-only. Query output is not a complete security certification. Fresh CI for this documentation/tooling commit pending.
