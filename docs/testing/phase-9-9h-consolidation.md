# Phase 9.9h — consolidation checkpoint

Orders baseline: 30379ba27a297b28a286a5f53bafd61ce54dc519 (PR 118 merged).
Dev baseline: 0068fa63375dbbd1e84a5b9b9d08a73e0ca230d7.
Common ancestor: 45ce33923b52b1f27a2f0cc6354868482d4654f2.
Orders is 122 commits ahead and 6 behind dev; 136 Orders-side and 11 dev-side changed files.

## Verified evidence
PR 118 CI run 47655654388 on 69bcd334d4acfc944b4305ae486c9fb1f9fa7e0b passed clean npm install, frontend build and 139 tests, backend build and 193 tests (2 skipped). This is pre-merge evidence, not integrated runtime evidence.

## Reconciliation
Three-way blob comparison confirms identical package-lock.json on both branches. Program.cs, dashboard.component.ts and docs/architecture/038-phase-7-regression.md are dev-only changes relative to the common ancestor. Live tables and menu templates differ on both branches: preserve Orders functionality and dev fixes. Remaining dev-side files to inspect: restaurant shell, onboarding, readiness summary, setup readiness service and page-state tests. Do not overwrite overlapping files wholesale.

Use a separate integration branch, merge dev into it with normal Git conflict resolution, inspect every dev-side change, and rerun clean CI. Do not merge into dev or main without explicit approval.

## Outstanding gates
- Disposable database migration ordering, security SQL and opt-in transaction tests.
- Actual two-tenant/outlet HTTP and SignalR authorization and revocation.
- Real notification delivery, browser conflict and accessibility tests.
- Confirm feature flags remain disabled; no production migrations or deployment.

This checkpoint records evidence and reconciliation scope only; it does not claim that dev has been integrated or that runtime gates have passed.
