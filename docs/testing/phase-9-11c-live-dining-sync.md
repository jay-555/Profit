# Phase 9.11c — Live Dining synchronization checkpoint

Base: merged PR #128, 07fd804564b2d6f88922180c720f1f21bfba5961.
Hosted read-only check: live_dining_tables, dining_sessions and dining_session_table_assignments each contain zero rows. Both uq_dining_session_open_table (table_id WHERE closed_at IS NULL) and uq_active_dining_table_assignment (table_id WHERE released_at IS NULL) exist and their definitions were retrieved. Prior audit verified scoped foreign keys and RLS. No hosted changes in this PR.

## Candidate sequence and adoption
1. dining_outlet_integrity.sql — already applied on hosted database.
2. live_dining_foundation.sql — already applied on hosted database.
3. dining_session_table_assignments.sql — already applied on hosted database.
4. dining_assignment_cutover.sql — new guarded candidate, not applied.

The first three scripts remain version controlled under supabase/pending. Do not replay them on hosted BhookDesk or mark them applied merely because tables exist. Before promotion to the custom migration runner, compare full column types/defaults/nullability, constraints and validation flags, indexes, policies, effective grants and dependencies with a clean database built from the exact candidates. Record matching versions/names in the custom journal only after equivalence is proven, in a reviewed maintenance transaction. For fresh installs execute candidates in dependency order, without nested transaction boundaries. Allocate unique versions during promotion; no journal entries are invented here. Unknown V1 journal entry remains preserved.

## Cutover
Legacy unique index blocks reopening the source table while the transferred session is still open. Assignment uniqueness is the intended authority. New candidate locks all three operational tables, verifies valid unique partial assignment index and lifecycle consistency, then drops only the legacy index. It retains dining_sessions.table_id and history. Run only after verifying every deployed reader/writer is assignment-aware and stopping legacy writers. Use a bounded lock timeout and one transaction. Never automatically recreate the old index after new sessions have reused a source table; rollback requires maintenance and conflict analysis.

## Regression gate
Existing LiveDiningIntegrationTests.LifecycleConcurrencyAndIsolation already exercises competing opens/transfers, source Ready then Open while destination session is active, merge/release/close and history. Run against isolated database after applying the exact candidate sequence, without manually dropping the index outside the candidate. Confirm test executes, not skips. Also test cutover rejection when active assignment index is missing or invalid, or lifecycle rows are inconsistent; verify rollback retains legacy index. Run order integration fixtures after order schema dependencies are installed.

## Remaining blockers
No full schema equivalence proof, journal adoption, hosted index removal, deployed writer inventory, backup/restore rehearsal or isolated runtime execution in this checkpoint. Candidate is deliberately outside automatic migrations pending those gates. No feature flags or deployment. Phase 9.11f/g must promote and rehearse candidates; 9.11h handles approved hosted rollout. Keep integration PR #125 unmerged.
