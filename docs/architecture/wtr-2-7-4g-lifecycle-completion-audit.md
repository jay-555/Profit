# WTR-2.7.4g — Lifecycle completion audit

## Evidence

- a Transfer: source cleaning/destination occupied, unchanged session/customer/order/KOT/summary, stale/foreign/capacity rejection.
- b Merge: two assignments, one visit, unchanged independent occupied visit, deduplicated server subtotal, repeated merge rejection.
- c Release: final-member and capacity protection, version checks, cleaning and independent next visit.
- d Customer/order continuity: four draft rounds through table changes, customer UUID reuse, idempotency, cross-session retry rejection, closed-session guard, existing confirmed rounds.
- e Incremental KOT: independent tickets, retry idempotency, preparing status continuity, exact stored subtotal, draft/cancelled exclusion and existing billing acceptance.
- f Concurrent lifecycle: competing source/destination, merge/transfer, release/transfer, create/transfer, close/create and KOT/merge races, unique active assignments.
- g Deterministic contention: hold actual outlet advisory lock and observe two blocked sessions (direct or indirect pg_blocking_pids) before release. Tenant authorization guard: hold exclusive tenant row, observe queued transfer, commit membership revocation and assert denial/no writes. Inject unique violation at destination assignment INSERT after original release; assert rollback of floor/history, retry success. Original business snapshot and subtotal unchanged. Increased fixture timeout 180s; bounded 15s barrier waits. All use disposable DB; production code/permissions/schema unchanged.

## Release gates

CI for g must pass. Queued authorization revocation is tested using tenant row lock and direct fixture membership update; an already authorized transaction holds shared locks, so later revocation is serialized, not retroactively cancelled. Full application-level role/override mutation race, mixed waiter/POS browser-to-API-to-DB activation, component notification tests, full pagination and atomic session snapshot remain outstanding. Existing waiter gates remain false, reserved keys inactive, no hosted migrations/deployments. Lifecycle regression is not production waiter release approval. Verify actual rehearsal test execution and CI evidence before merge. Next phase should follow the existing roadmap after reviewing these gaps.
