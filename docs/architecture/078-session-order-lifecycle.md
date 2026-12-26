# Phase 9.6a — dining session and order lifecycle

## Existing implementation verified
OrderHeader carries SessionId; orders have scoped session foreign keys. LiveDiningRepository.GroupChange locks outlet and active session, changes table assignments on transfer/merge/release, and blocks close when draft or confirmed orders exist. Merge means adding an available table to the same session, not merging two occupied sessions. Multiple orders per session are already supported. No change to these semantics in this PR.

## Contract for subsequent slices
- One active session can occupy multiple tables; a table can have at most one active assignment. Orders retain session ID, tenant, outlet, identity, snapshots and versions on assignment changes.
- Draft: editable, cancellable, nonempty required for confirmation. Confirmed: immutable in this phase, outstanding until future checkout. Cancelled: terminal, excluded from active subtotals. Completed: terminal, reserved for future checkout; no new completion endpoint or payment assertion.
- Close requires no draft or confirmed orders. Empty drafts block closure too. Missing order schema compatibility is existing behavior; before release verify feature/schema readiness and fail closed when ordering is enabled. Unknown states must not silently allow close.
- Session summary: scoped owner-only read, active session required, 404 for absent/foreign/closed session, 503 for unavailable schema. Return session ID, currency, draft/confirmed/cancelled/completed counts and separate snapshot subtotals for draft and confirmed; no tax, discounts, payments or amount-due claims. Sum line quantity times base snapshot plus modifier snapshots, without join multiplication. Use one consistent read transaction; never reprice historical rows. Do not aggregate mixed currencies into INR.
- Floor UI: share one summary per session across all assigned tables; deduplicate session IDs in floor totals. Unknown/unavailable summary must not display zero as fact. Scope changes discard stale responses. Batch reads preferred over N+1; no new realtime protocol yet.
- Multiple orders: select existing order or explicitly create another draft with idempotency UUID. No automatic consolidation or confirmed-order mutation.
- Transfer/release/merge: preserve order IDs and session ID; destination must be available and scoped, capacity and versions checked. Occupied-session consolidation deferred.
- Lock order: existing catalog lock before outlet lock for catalog-dependent writes; session operations take outlet lock then session/assignment locks. Do not acquire catalog lock after outlet lock. Future checkout must coordinate same outlet lock and session state.
- Regression: empty draft, multiple orders, cancelled exclusion, shared-table deduplication, transfer/merge/release identity, close/create race, foreign tenant/outlet, rollback, missing schema, stale versions, mixed currency and historical snapshot totals.

## Delivery sequence
9.6b summary API; 9.6c floor indicators; 9.6d multiple-order UX; 9.6e assignment integration; 9.6f close safeguards; 9.6g regression. Phase 9.5 release gates remain outstanding. No schema changes, deployment, feature activation or runtime tests in 9.6a.
