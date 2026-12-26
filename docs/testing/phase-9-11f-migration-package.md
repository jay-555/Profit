# Phase 9.11f — Migration implementation package

Merged PR #131 verified at 4c374393e1519c3416e9da1d706711fbfbe859b5. ADR remains proposed pending explicit approval; continuation authorizes repository preparation, not hosted changes.

The manifest orders nine existing candidates. Generate deterministic SQL with python3 scripts/build-phase9-migration-package.py > phase9-rehearsal.sql. The builder does not connect to any database. It embeds SHA-256 source digests and rejects unexpected sequence or standalone transaction boundaries. Generated SQL is psql-specific, atomic, and requires hospitalityos.disposable=YES. Never set that marker on a hosted or shared database. Run only in an isolated disposable baseline with verified local connection. The first three scripts are already applied on hosted BhookDesk: never run the generated full package there.

## Rehearsal
Apply ten corrected baseline migrations on isolated Supabase with actual auth schema; recover missing V1 migration provenance before claiming full clean-install parity. Generate package, inspect SQL, execute with psql ON_ERROR_STOP, run both manifest security gates and both opt-in integration fixtures, verify TRX execution not skips. Test rollback on injected failure and assignment preflight rejection. Rehearse upgrade separately from a verified hosted schema clone; compare full definitions before adopting first three scripts. Do not mark journal entries based on existence alone.

## Promotion blocked
No versioned files added to automatic startup migrations: ADR approval, V1 provenance, legacy writer inventory, role writer compatibility, full schema equivalence and coordinated maintenance cutover are outstanding. Allocate custom runner versions only after these gates; preserve existing journal. No hosted DDL, flags, data changes or deployment. No automatic legacy order import. Package generation and runtime tests must be verified before release.
