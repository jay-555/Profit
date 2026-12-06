# Phase 10.8e — Deployment and rollback runbook

Status: NO GO. This runbook is a proposal, not deployment authorization. Applies to BhookDesk Phase 9 orders and Phase 10 KOT/KDS. Release coordinator, database operator, API/frontend operator and QA approver must be assigned before execution.

## Gate 0 — Approval and evidence
- [ ] Record exact candidate SHA, immutable backend/frontend artifact identifiers, prior known-good artifacts and all final CI run URLs. Require green Orders validation, database rehearsal (five named fixtures) and browser gate (19 named scenarios).
- [ ] Close Phase 9.15 and 9.16; reconcile actual catalog, migration journal, V1 provenance and writers; approve active legacy order disposition. See phase-10-upgrade-readiness.md and phase-10-security-review.md.
- [ ] Rehearse populated upgrade and restore on authorized isolated infrastructure. Record backup identifier, restore test, recovery time and recovery point objectives approved by operator.
- [ ] Verify deployment target, backend DB identity, JWT issuer/audience, CORS, secrets and redacted logs. Explicitly override Database__AutoMigrate=false on every instance, including development profile. Keep Orders__Enabled, Kot__Enabled, Realtime__OrdersEnabled, Realtime__KotEnabled and Realtime__LiveTablesEnabled false for new activation; do not disable an existing live workflow without an approved maintenance plan.
- [ ] Approve maintenance window, traffic drain, rollback authority, monitoring thresholds and support contact. Stop if any evidence is missing.

## Gate 1 — Database and application deployment
1. Drain affected writers and confirm no in-flight transactions. Capture pre-upgrade catalog, journal and scoped row fingerprints; verify backup accessibility.
2. Apply only reviewed migration package through approved runner with bounded locks and atomic journal updates. Phase 9 dependencies precede KOT. Stop on any error or drift; never manually mark a failed migration applied.
3. Verify schema, RLS, effective grants, constraints, legacy data preservation and journal. Keep flags off.
4. Deploy backend candidate with automatic migrations disabled. Verify health, exact build identity, authorized disabled-feature responses and anonymous rejection.
5. Deploy matching frontend artifact; verify build identity, routing and authentication. Kitchen navigation may remain visible while disabled; communicate maintenance state.
6. Do not advance until QA and release coordinator approve each gate.

## Gate 2 — Controlled activation and smoke tests
Use approved synthetic identities and isolated test outlets; do not create test orders in live customer sessions. Enable Orders first, validate Phase 9 workflows, then enable Kot and validate dispatch; enable kitchen realtime last. Other realtime flags require their own approval. Verify effective configuration across all instances after each change.
- [ ] Owner login, refresh, expiry and logout; wrong tenant/outlet, inactive membership and nonowner rejection.
- [ ] Open table, create customized order, confirm, dispatch once; retry identical dispatch after lost response; reject stale versions and invalid routing without partial records.
- [ ] KDS queued → preparing → ready → served, immutable snapshots and audit; served must not settle or complete the order.
- [ ] Two authenticated terminals receive scoped invalidations, reconnect and recover; unrelated tenant/outlet and revoked user receive no events.
- [ ] Verify Phase 9 multiple orders, transfer, merge, cancellation, catalog changes and unresolved-order closure guard.
- [ ] Record HTTP statuses, timestamps, sanitized correlation IDs, scoped database assertions and build SHA. Obtain QA sign-off.

## Gate 3 — Monitoring and rollback
Monitor 5xx/503, unexpected 401/403, dispatch conflicts, duplicate or missing tickets, database lock waits, latency, connection failures and missed notifications. Agree numeric thresholds and observation duration before rollout; none are established by current performance evidence. Any confirmed tenant leakage, data corruption or duplicate dispatch is an immediate stop.

On incident: stop further activation; disable Kot__Enabled and Realtime__KotEnabled on every instance, drain in-flight requests and verify authorized kitchen HTTP returns 503 and notifications stop. Preserve committed tickets and audit events. Coordinate manual kitchen continuity and reconcile outstanding tickets before resuming. If Orders itself is affected, disable it only with an approved service continuity plan. Capture incident evidence without tokens or customer details.

Rollback frontend/backend to known-good artifacts only after verifying compatibility with the additive schema and disabled flags. Do not drop KOT tables, reverse journal entries, delete orders or restore over live data as an automatic rollback. Pre-commit DDL failure rolls back transaction; post-commit recovery requires separate DBA approval, reconciliation of writes since backup and a tested restore plan. Re-run smoke/security gates before reactivation.

## Historical QA context
The supplied BhookDesk Phase 9 QA report recorded 22 PASS, 1 FAIL, 9 BLOCKED, 2 NOT RUN, 2 NOT IMPLEMENTED and 1 N/A. Its ten authenticated end-to-end workflows were blocked at that time. The duplicate migration version finding and target schema reconciliation must be checked against current evidence, not assumed unchanged or resolved. Later synthetic CI does not substitute for hosted authenticated browser/API/network validation.

At authoring, PR 158 head 279c3a5273a7c6c0bfa90f02f97ae58b33794847 had Orders validation run 47689309984, database rehearsal 47689310026 and browser smoke 47689309988 in progress. These are not final candidate results. No deployment, backup, hosted DDL or flag change was performed.
