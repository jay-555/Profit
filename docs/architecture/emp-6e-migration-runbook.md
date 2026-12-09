# EMP-6E — employee migration reconciliation (rehearsal only)

## Dependency order
1. Existing versioned tenant/member/role migrations.
2. Phase 9 candidate package, including outlet composite keys and staff assignments.
3. Employee schema candidate, then security gate.
4. Existing KOT/billing rehearsals and mandatory repository/HTTP tests.

The deterministic builder scripts/build-employee-migration-package.py emits a SHA-256-tagged SQL package with a disposable marker, dependency checks, Auth column checks, partial/duplicate schema refusal, a five-second lock timeout and a transaction. The CI rehearsal deliberately fails before commit, checks schema absence and existing data fingerprints, applies on a populated staff/outlet fixture, rejects replay, rechecks fingerprints and runs the existing security gate. No application flag changes.

## Hosted release checklist (not executed)
- Confirm actual project and authorized maintenance window; take verified backup and document restore path.
- Compare migration history and catalog against the exact candidate and Phase 9 dependencies; do not infer applied migrations from table names alone. Stop on partial or divergent schema.
- Verify PostgreSQL compatibility, private schema grants, validated composite foreign keys and backend database role access. Confirm Auth schema compatibility without editing managed Auth tables.
- Generate the actual versioned migration using Supabase CLI migration new after prerequisite migration provenance is reconciled. Do not copy the disposable marker or intentional failure into a production migration. Review migration history and dry-run on isolated staging first.
- Keep IntentEnabled, DeliveryEnabled and AcceptanceEnabled false until all release gates pass.
- On failure before commit, roll back the transaction. After commit, disable flags and prefer forward repair; do not drop employee tables containing real data.

No hosted database connection, migration application, repair of migration history or provider calls in this change. The final versioned migration and hosted catalog/advisor checks remain outstanding. CI execution is required before claiming this rehearsal passed.
