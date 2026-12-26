# WTR-5.5 — Live waiter estimate

The waiter workspace shows a session estimate only when the waiter rollout is enabled and the active tenant grants dining:payable_read. The backend independently enforces scope and grants. Production defaults stay unchanged.

The estimate uses the session API across all confirmed rounds. Amounts are integer paise converted to INR for display. The draft subtotal excludes tax and is never added to confirmed payable. Null confirmed payable means no confirmed items. Zero remains a valid amount. Existing order subtotals remain separately labelled before tax.

The panel follows the workspace's SignalR subscription, invalidations and 30-second refresh. A scope change, reload, or selected order/version change replaces the request. During pending mutations, unresolved recovery, stale workspace data or a disconnected subscription the panel hides its amounts. Old subscriptions and expiry timers are cancelled. Retry reads the same scoped endpoint without changing the cart.

The client accepts checkout-discounts-v1, INR, unissued snapshots with a matching session and a SHA-256 revision. A response expires 45 seconds after the server timestamp, with up to five seconds of future clock skew tolerated. Requests time out after ten seconds. A 409 directs staff to the cashier. An unavailable estimate must never be replaced with a subtotal.

Angular tests cover scope, cancellation, reconnection, retry, timeout, expiry and invalid responses. The isolated waiter browser fixture checks a draft of ₹200.00 and a confirmed estimate of ₹409.50 before serving. Run the full fixture before production rollout.
