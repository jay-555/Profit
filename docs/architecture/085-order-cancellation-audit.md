# Phase 9.7a — cancellation and audit contract

## Existing behavior
OrderRepository.Execute validates a nonblank reason up to 500 characters, authorizes the scoped owner, takes the outlet lock, checks active session and expected version, updates draft to cancelled and inserts the cancellation event in the same transaction. Items and price snapshots are retained. Repeat cancellation returns conflict. Confirmed cancellation is not currently allowed.

## Audit read contract (9.7b)
GET /api/tenants/current/orders/{id}/events?offset=0&limit=50; existing Orders:Enabled and scoped owner permission apply. Validate order identity and pagination, maximum 100 rows. Return 404 for absent or foreign order; allow historical closed sessions. Use one repeatable-read transaction with scoped order existence check and events ordered by version ascending. Return version, event type, actor ID, reason and UTC occurrence time; no email, user profile or inferred item-level change details. Return offset, limit, hasMore. Existing edited events are generic, not full before/after snapshots. Never expose events by unscoped order ID.

## Cancellation policy (9.7c–d)
Keep existing draft endpoint compatible. Normalize reason server-side, require meaningful nonblank text, max 500 characters; UI may offer reason presets but do not invent historical reason codes. Actor comes from authenticated context, never request body. Expected version mandatory. Preserve original snapshots, append exactly one event atomically, reject stale/repeated writes with 409. No hard delete, no reopening terminal orders.
Confirmed cancellation must be a separate explicit action, owner-only, disabled by default. Before enabling it require verified absence of kitchen dispatch, billing/payment and inventory commitments or coordinated compensating workflows. These modules are not implemented yet; absence of a table is not proof of no commitments. Until a safe integration contract exists, reject confirmed cancellation rather than bypass lifecycle checks. Completed orders cannot be cancelled; future refunds/voids separate. No payment or stock side effects in this phase. Future cancellation and checkout must share outlet/session locking; catalog-dependent operations acquire catalog lock first.

## UI and verification (9.7e–g)
Show status, reason, historical subtotal and audit timeline. Cancelled orders contribute zero to active session subtotal; distinguish historical subtotal from payable amount. Explicit confirmation, stale-version recovery, no automatic retry of destructive writes. Scope changes clear timeline and pending results. Test authorization, closed historical reads, pagination, reason boundaries, rollback, concurrent cancel/confirm, immutable snapshots and event ordering. Verify DB grants and append-only enforcement before release; current application behavior alone is not tamper-proof. Prior release gates remain outstanding.

## Delivery
9.7b audit API; 9.7c reason validation and authorization; 9.7d confirmed cancellation policy gate (no unsafe activation); 9.7e cancellation UX; 9.7f timeline; 9.7g regression. This architecture-only slice changes no runtime code, schema or flags. No tests executed.
