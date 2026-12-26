# Phase 10.8b — Upgrade readiness (NO GO)

Candidate only: supabase/pending/kot_foundation.sql. Do not promote into automatic migration discovery yet.

## Dependency order
1. Reconcile deployed app_schema_migrations against repository baseline and recover missing V1 migration provenance.
2. Verify/adopt the first three Phase 9 manifest entries only after catalog equivalence review; apply remaining Phase 9 candidates in reviewed order.
3. Verify restaurant_orders and restaurant_order_items scoped keys, menu_items and kitchen_stations routing, active session constraints, and backend writer permissions.
4. Apply KOT foundation in one transaction with bounded lock wait, then run KOT security gate. Keep feature flags disabled.

## Rehearsal
Existing disposable CI tests intentional rollback and successful application. Added deterministic row fingerprints for Phase 9 orders/items before and after DDL, duplicate application rejection, and security recheck. This is not a populated upgrade rehearsal: empty tables can pass fingerprints. Duplicate rejection is not migration runner idempotency.

## Required before hosted upgrade
- Obtain read-only target catalog, journal, dependencies, effective grants, legacy writer inventory and active order disposition. Compare exact definitions, not names alone.
- Rehearse on an authorized isolated representative copy containing historical and active orders, modifiers, sessions and legacy KOT data. Compare row counts and content, constraints, grants and journal before/after; test runner repeat and interrupted migration.
- Confirm backup/restore evidence, maintenance window, lock impact and backend identity. Preserve V1 tables and historical data; no dual writes or destructive cleanup.
- Assign a reviewed unique migration version only after reconciliation. Record journal entry atomically with DDL using the approved application runner; never manually mark an unverified migration applied.
- On failure before commit roll back; after commit disable KOT features and preserve records. Any database recovery requires separate approval.

Phase 9.15 and 9.16 remain mandatory. No hosted migration, journal mutation or activation authorized. CI for these changes is pending.
