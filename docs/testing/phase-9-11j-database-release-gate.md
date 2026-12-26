# Phase 9.11j — Database release gate

Decision: NO-GO for hosted Orders activation. Continue independent test preparation with flags off.

## Evidence
- PR #133 merged at d4e9af335f837873c9ff705758d2d58fcfa4effe.
- Database rehearsal run 47673170079 succeeded, including schema/rollback and mandatory non-skipped Live Dining and Orders integration fixtures.
- Orders validation run 47673300060 on merge commit succeeded.
- Rehearsal used synthetic auth and filename-based baseline execution, not the application migration runner or a hosted schema clone.
- Latest hosted preflight: two legacy orders, zero open sessions and active assignments, 11 journal entries, legacy open-table index present, Phase 9 order tables absent.
- Hosted audit: three Live Dining tables have RLS enabled, zero policies and no effective anon/authenticated table or column access. Seven dependency/order tables absent.
- User waived backup requirement for development database; no recovery proof. This waiver does not apply to production.

## Blocking acceptance criteria
- Recover V1 migration provenance and inventory legacy writers; resolve active legacy test orders without deleting or silently rewriting history.
- Prove existing-schema upgrade equivalence and custom runner journal adoption, including repeat execution.
- Verify role writer compatibility, maintenance window and coordinated assignment cutover.
- Execute approved hosted migration and verify all ten operational tables, scoped constraints, effective privileges and assignment authority.
- Verify backend database identity and authenticated API, browser and SignalR isolation in subsequent phases.
- No automatic promotion, deployment, feature activation or hosted journal edits in this checkpoint.

## Next
Phase 9.12 authenticated API harness preparation can proceed against isolated fixtures. Hosted end-to-end tests and integration PR #125 remain blocked. Revisit this gate with actual rollout evidence before enabling Orders.
