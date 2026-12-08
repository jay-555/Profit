# Phase 10.7h — Regression evidence

Status: NO GO. PR 158 remains open. Evidence below is for commit 171a508e47e3ecfbba75bb8628837d3d79050bc9, not subsequent commits.

| Workflow | Run | Observed status |
|---|---|---|
| Orders validation | 47688299927 | frontend/backend running; migration versions passed |
| Phase 9 database rehearsal | 47688299916 | running |
| Phase 9 browser smoke | 47688299930 | running |

Required: all three workflows green on the final candidate, five named disposable fixtures passing exactly once, all 19 named browser scenarios passing without skips or retries. Preserve the TRX and browser report artifacts. A green earlier SHA is not evidence for a later SHA.

The database rehearsal is clean-baseline only. Browser APIs and SignalR server are simulated; TestServer WebSocket delivery is separate. Neither establishes hosted authentication, actual post-commit notification delivery or existing-schema upgrade safety. The Phase 10 release gate remains authoritative. Phase 9.15 and 9.16 are deferred, not waived. No hosted changes or activation authorized.

Before release, record final SHA, run URLs, outcomes and unresolved gaps in a reviewed follow-up. Do not mark this checkpoint passed until actual results are available.
