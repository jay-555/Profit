# Phase 9.9a — static integration audit
Reviewed merged OrdersController, workspace, audit validator, realtime notifier and package manifests at 08dbc72faddf663d06d9b487ccc7fbf062d0cdd1. Controller explicitly classifies seven mutations; POST summary and modifier validation remain reads. Both scoped contexts and owner permission required; repository authorization and actual HTTP enforcement still need tests. Notifier uses direct scoped recipients, revalidation and two-second best-effort deadline; check/send race and single-instance delivery remain. Workspace defers invalidation while editing, but scope changes clear drafts; route guard does not cover every scope switch. Independent list/details/audit/summary reads are not atomic. Fixed null audit event validation and added regression test.
## Release blockers and ownership
- 9.9b: real two-tenant/outlet HTTP and hub authorization, revocation, grants/RLS and reserved-role denial.
- 9.9c: lifecycle, version conflicts, idempotency, transaction rollback and notification boundaries.
- 9.9d: catalog identity, price snapshots, override availability and confirmation revalidation.
- 9.9e: session transfer/merge/release/close and deduplicated totals.
- 9.9f: scope-switch draft protection, conflict UX, stale reads and accessibility.
- 9.9g: confirmed package-lock.json lacks @microsoft/signalr root dependency and package entry despite package.json 8.0.7; regenerate using npm, run clean install, Angular build/tests and backend build/tests. Verify disposable schema and migration ordering.
- 9.9h: reconcile dev divergence, review evidence and consolidate only after explicit approval.
No runtime verification, migrations, deployment or activation performed. Static audit is targeted, not exhaustive; no production readiness claim. Keep feature flags disabled until gates pass.
