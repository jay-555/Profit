# Phase 6C.5b — candidate database constraint
Candidate SQL is deliberately outside migrations/ until generated with Supabase CLI and tested locally. Existing Npgsql migrator applies each migration in a transaction. Do not apply this candidate to a remote database.
1. On a disposable local database, inspect mismatches using preflight in 011. Resolve manually if any.
2. Run supabase migration new dining_outlet_integrity and copy candidate SQL into generated file. Verify migration order and existing duplicate version 20261205000003 before running. Do not rename applied migrations without reconciliation.
3. Apply with the project's local migration runner. Run supabase/tests/dining_outlet_integrity.sql via psql with ON_ERROR_STOP=1 against the local database, with a seeded tenant. Test uses rollback and checks exact constraint name. Also test migration rejection on inconsistent historical fixture and verify existing data preserved.
4. Run local advisors, migration list and application regression tests. Commit generated migration and remove pending candidate.
No RLS changes: composite FK is relationship integrity, not authorization. Existing tenant-member reads remain until assignment design. No live DB changes, tests not executed; CLI and local PostgreSQL unavailable. Existing individual foreign keys retained to avoid changing deletion semantics.
