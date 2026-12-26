# Phase 9.11a — Database audit and baseline

Audit date: 2026-12-06. Read-only hosted metadata queries; no DDL, DML, flags or deployments in this phase.

## Provenance
- BhookDesk project zrewafkyzkcprytihcpv, Bhookdesk connection only.
- Audited feature/phase-9-orders at f5b6b15a63136f1f7d0ce7f57e14c089895c3757; dev at 0068fa63375dbbd1e84a5b9b9d08a73e0ca230d7; 138 ahead, zero behind. Integration PR #125 was not merged at audit time.
- Uploaded QA report for same commit: 152 frontend, 193 ordinary backend and two separate disposable PostgreSQL fixtures passed; target authenticated runtime remained blocked. This audit resolves catalog access, not those runtime gates.

## Hosted catalog
27 public ordinary tables, all with RLS enabled: app_schema_migrations, dining_areas, dining_session_table_assignments, dining_sessions, dining_tables, kitchen_stations, kot_tickets, live_dining_tables, menu_availability_logs, menu_categories, menu_item_variants, menu_items, modifier_groups, modifier_options, order_events, order_item_modifiers, order_items, order_payments, orders, outlet_closures, outlet_hours, outlet_menu_items, outlets, platform_admins, profiles, tenant_members, tenants.

Missing: staff_outlet_assignments, outlet_variant_overrides, outlet_modifier_overrides, restaurant_orders, restaurant_order_items, restaurant_order_item_modifiers, restaurant_order_events.

## Journal comparison
| Version | Hosted name | Repository status |
|---|---|---|
| 20261203000001 | multi_tenant_foundation | matching filename |
| 20261203000002 | rbac_and_member_management | matching filename |
| 20261204000001 | platform_admins | matching filename |
| 20261205000001 | restaurant_setup | matching filename |
| 20261205000002 | outlets | matching filename |
| 20261205000003 | menu_management_v1 | matching filename, duplicate version |
| 20261205000004 | dining_tables | repository uses 20261205000003 instead |
| 20261206000001 | payment_preferences | matching filename |
| 20261206000002 | receipt_preferences | matching filename |
| 20261206053548 | receipt_field_visibility | matching filename |
| 20261207000001 | order_management_v1 | no matching migration file on audited branch |

Filename matching is not proof of SQL equivalence. Do not rewrite the hosted journal or replay the baseline. Recover provenance of V1 migration before deciding how to reproduce a clean install.

## Runner audit
MigrationPlan.Load sorts by numeric-string version and does not reject duplicates. Create filters by applied version only; empty-journal baseline uses existence of tenants and configured cutoff, not full object verification. NpgsqlDatabaseMigrator reads version alone and records with ON CONFLICT(version) DO NOTHING. Each applied script and journal write share a transaction; baseline records do not share that transaction. No checksum comparison. Duplicate versions can be silently conflated. Phase 9.11b should validate uniqueness before connecting, check journal name conflicts, and test clean/upgrade paths. Review nested BEGIN/COMMIT in candidate scripts before promotion.

## Pending scripts
| Candidate | Hosted evidence | Action |
|---|---|---|
| dining_outlet_integrity | earlier audit verified unique area/outlet and composite FK | verify equivalence, do not replay |
| live_dining_foundation | tables and scoped FKs present, manually applied | reconcile verified schema with journal |
| dining_session_table_assignments | table and scoped FKs present, manually applied | verify assignment cutover |
| restaurant_role_integration | role/policy equivalence not yet established | inspect before promotion |
| staff_outlet_assignments | table absent | dependency review |
| outlet_variant_overrides | table absent | catalog compatibility review |
| outlet_modifier_overrides | table absent | catalog compatibility review |
| order_foundation | all four restaurant_order tables absent | architecture decision first |

Live tables, sessions and assignments each have zero rows at audit time. Their scoped FKs and session scope unique constraint are present. Session indexes include uq_dining_session_open_table, idx_dining_sessions_scope and uq_dining_session_scope. The legacy open-table index can conflict with transfer then reopen of the original table. Remove only in reviewed assignment-authoritative cutover, after checking all readers/writers and rehearsing regression. No index removed in this audit.

## V1 preservation and dependencies
Counts: orders 2, order_items 3, kot_tickets 2, order_events 5, order_payments 0. User confirmed existing orders are test data; preserve them. V1 status constraint allows open, in_kitchen, ready, served, completed, cancelled. Phase 9 candidate uses draft, confirmed, cancelled, completed. V1 also supports dine_in, takeaway, delivery, parcel and payment statuses. V1 order_items, kot_tickets, order_payments and order_events reference orders with ON DELETE CASCADE; modifiers reference order_items with cascade; items reference KOT and kitchen station with SET NULL and menu item with RESTRICT. Do not drop or rename V1 objects or infer status mapping. Phase 9 uses session-scoped order storage. Explicit writer ownership, client consumers, KOT/payment crosswalk and historical retention need an ADR before enabling orders.

## Security baseline
All 27 tables have RLS enabled, not proof of tenant isolation. The three new live tables have no listed policies and no effective anon/authenticated table privileges among SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER. Column grants, backend effective role, real identities and runtime isolation remain to be checked. V1 has public-targeted policies for operational staff mutations and tenant member reads; policy names alone do not prove access safety. Review predicates and effective grants before deciding coexistence.

## Remaining gates
This is a metadata baseline, not a restorable backup or exhaustive schema equivalence proof. Full column/default/index/policy predicate and dependency comparison, migration SQL provenance (especially V1), recovery snapshot and restore rehearsal remain required before rollout. No hosted authenticated HTTP or SignalR tests run here. No new automated tests executed in this documentation phase.
1. 9.11b: reconcile duplicate filenames and harden runner; preserve journal.
2. 9.11c: synchronize manually applied Live Dining objects and test transfer/reopen cutover.
3. 9.11d: review staff/catalog dependencies.
4. 9.11e: approve authoritative order model and V1 compatibility.
5. 9.11f–j: implement reviewed migrations, clean and upgrade rehearsal, backup and controlled rollout, security and regression gates.
Keep flags off and do not merge integration PR #125 until release blockers are resolved.
