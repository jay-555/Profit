# Phase 10 release gate — NO GO

PR 157 is implementation and validation only. Keep Orders:Enabled, Kot:Enabled and Realtime:KotEnabled disabled in hosted environments. Phase 9.15 and 9.16 are deferred, not waived.

## Evidence required before activation
- All backend, frontend and browser CI green at exact candidate SHA.
- Disposable PostgreSQL rehearsal of Phase 9 plus station routing and KOT foundation; verify rollback and existing-schema upgrade, journal reconciliation and legacy writer disposition.
- Verify RLS, absence of client policies and effective table/column grants for anon/authenticated on all KOT tables; test scoped foreign keys.
- Authenticated HTTP tests: dispatch confirmed active order; reject draft, stale version, missing station, wrong tenant/outlet; same dispatch replay; competing dispatch IDs; atomic rollback; ticket snapshots and audit.
- Lifecycle tests: queued to preparing to ready to served; reject skipped transitions, stale versions and cross-scope requests; simultaneous mutations.
- Browser tests: explicit confirmation, lost response recovery, duplicate click, outlet switch, KDS lanes, notes, pagination, conflict refresh.
- SignalR tests: authorized same-outlet delivery after commit, no failed-write events, other outlet/tenant and revoked access isolation, reconnect recovery.
- Resolve POS live status, feature-aware navigation, kitchen staff authorization, global station filtering, table labels and dispatch navigation protection or document explicitly approved restricted scope.
- Hosted migration and activation require separate approval, recovery plan, verified schema and authenticated end-to-end smoke tests.

## Current evidence
At 1d4b05d: browser workflow passed; backend and database rehearsal failed compilation (missing configuration extension import); frontend 151/152 passed, owner navigation expectation stale. Fixes committed, rerun required. Existing Phase 9 rehearsal does not establish KOT schema correctness. Lifecycle unit cases and dispatch response validation are not integration or security evidence.

## Rollback
Disable KOT realtime first, then KOT dispatch and kitchen actions. Preserve committed tickets and audit records. Do not drop tables or revert data automatically. Reconcile in-flight orders and verify historical reads before any separately approved database recovery.

Release decision: NO GO until evidence and explicit activation approval exist.
