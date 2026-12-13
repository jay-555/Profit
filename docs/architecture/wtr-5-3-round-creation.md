# WTR-5.3 — Additional waiter rounds

POST /api/tenants/current/orders retains the client-generated order UUID. The server checks orders:create and outlet assignment before looking up that UUID. Only its creator can replay it for the original session. A matching replay returns the existing header without creating an event, even after the session has advanced.

For new orders the active session row and outlet lock cover the eligibility decision and insert. Waiter membership or the waiter role key triggers this check even without requireNoDraft. Other callers can request it explicitly. Legacy POS callers retain their independent order behavior. Custom roles without the waiter role key or membership role need a separately reviewed classification before activation.

| HTTP 409 code | Meaning | Waiter action |
|---|---|---|
| draft_exists | A draft already exists anywhere in the session | Refresh and select it |
| dispatch_pending | At least one confirmed order is empty or has items without current-version tickets | Verify the earlier dispatch |
| session_billed | An invoice exists for a confirmed round or a round is complete | Ask the cashier |

The server checks full item coverage across stations and pages. It does not require serving before another round. Cancellation of a draft releases the draft constraint. The browser clears the attempt only on a known rejection before acknowledgment or after verifying the created order. Ambiguous responses and failed readbacks retain the original recovery ID.

## Release boundary

The legacy checkout still issues one order at a time. A new waiter round cannot start after issuance. If creation wins the lock first, preventing legacy issuance against an earlier round is part of the WTR-6 consolidated checkout gate. Keep live multi-round rollout disabled.

The isolated acceptance scenario races two waiter identities without the client flag, checks creator replay and cross-actor denial, cancels the unused draft through the owner and verifies post-bill denial. It retains 51 session orders for pagination. Run this against the disposable database before release. In-memory SQL checks alone do not verify concurrent transaction behavior.
