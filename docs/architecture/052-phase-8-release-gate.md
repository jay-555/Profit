# Phase 8.7 — regression and release gate
Implementation closure is not production approval. Owner-only operations and subscriptions remain intentional. No staff roles activated. Fix missing nextStep/readiness imports on Phase 8 branch; this is only the compile fix from Phase 7.6, not integration of the entire PR48.
## Required before release
- Regenerate frontend package-lock.json (SignalR absent at reviewed base); npm ci, npm run build, npm test -- --watch=false --browsers=ChromeHeadless. Run dotnet test backend/tests/HospitalityOS.Application.Tests. Record actual outputs.
- Integrate remaining Phase 7.6 changes after reviewing conflicts. Verify desktop/mobile setup and floor.
- Disposable PostgreSQL only: reconcile duplicate migration versions; apply verified dining integrity, live foundation and assignment cutover in coordinated order; validate backfill and remove legacy open-table index at cutover. Run existing opt-in integration scenario. No live schema changes authorized.
- Two real tenants, two outlets each, owner/nonowner/inactive users: GET list/detail and all six POST routes with missing/invalid headers, foreign table IDs, revoked membership, stale versions, insufficient capacity. Assert no writes or notifications on rejection. Verify RLS and direct grants, including earlier Phase 6 gates.
- Race open/transfer/merge/release/close and setup capacity/delete; inject failure after first write and verify full rollback. Setup mutation coordination remains unresolved.
- SignalR negotiate and WebSocket auth, origin allowlist at ingress, redact token query logs, expiry, scope switching, disconnect, revocation/check-send races, reconnect and missed events. Verify publisher off by default; enable only in disposable environment after security checks. No sensitive payload. Verify notification failure preserves committed success.
- Angular scope A/B/A, logout, pending requests, global 403 interceptor, refresh during mutation, timer cleanup and retry exhaustion. Verify no stale data. 
- Before Phase 9 production use, coordinate session close with unpaid orders; no order/billing gate exists yet.
## Evidence
PR61 merged. Static authorization contract tests authored (not HTTP integration tests); no compilation, test execution, database migration or deployment. Lockfile and Phase 6 security gates unresolved. Phase 8 may be reviewed as implementation baseline only; do not activate production. Phase 9 design can proceed separately with these gates carried forward.
