# Phase 4 certification

**Date** 19 December 2026, India time. **Scope** One dine-in sale on the working database, then the production controls that sit on that sale. Live QR, full offline capture, counter sales, pickup display, and a physical printer stay unresolved.

## Sale

Outlet YatriDeskMain, table F-1, one guest. The visit was seated, an Aloo Kadai at ₹200.00 was added, the order was confirmed, and one kitchen ticket was sent to the outlet station Main kitchen. Kitchen marked that ticket preparing, ready, and served. Checkout issued `POS/000000001`. The receipt preview showed the same invoice, cash ₹100.00 with ₹0.00 change, UPI ₹100.00, paid ₹200.00, and balance ₹0.00. The order then completed. The dining session stayed open.

The payment table has two rows for that bill, cash 10000 and UPI 10000, totaling 20000. The bill status is paid. The linked order status is completed. The session is not closed.

GST on this bill is ₹0.00 because the outlet tax policy applied from setup is composition with tax-inclusive prices. The invoice prefix was not configured; issuance still assigned `POS/000000001`.

## Controls

| Control | Result |
| --- | --- |
| Occupied table | **Resume order** opens `/pos/session/{session}?outlet=`. **Table details** stays a separate action. A free table still asks for the guest count. |
| Cash action | The cash control is **Exact cash**. A completed payment clears the amount so the next share uses the remaining balance. An in-progress amount is kept when the ledger refreshes without a new payment. |
| Mobile cart | Below 768 px the order panel is hidden unless `cartExpanded` is set. The toggle label, `aria-expanded`, and the `pos-cart-expanded` class read that same flag. |
| Corrections | Void, comp, and refund require a reason and a source item or original payment. The review step states that the sent ticket, issued tax, inventory, and paid balance stay unchanged until a different manager approves. The requester cannot approve their own request. Approval appends the decision; it does not rewrite the bill or the ticket. |
| Tender recovery | The live bill was split cash then UPI to zero. The client keeps one operation id and recovers a lost response by replaying that id. A changed payload for the same id conflicts in the payment repository. Card and UPI stay externally confirmed. No dynamic QR is created. |
| Kitchen | The send action is **Review and send**. A confirmed round that has not been sent says it is saved and not sent. Reprint, simulated failure, and retry use the print-job record. A failed job retries onto the same job. A printed job cannot be marked failed. |
| Shift close | Tender totals, cash expected against cash counted, open checks, and reason-coded voids, comps, and refunds come from the committed ledger. The known fixture reconciles to tender ₹175.00, cash expected ₹125.00, counted ₹98.00, variance ₹-27.00, one open check, and one void of ₹15.00 for "Duplicate plate". |
| Invoice history | A live billing refresh no longer discards the in-flight page. An empty result says no invoices were found. Access denial stays "Invoice access denied." A dropped connection says the history is offline. |

## Failure states

- **Order saved, not sent.** The round is confirmed and the kitchen copy says it has not been sent. Retry uses the same dispatch.
- **Sent.** The ticket id is the one shown on the kitchen card. Reprint does not create a second ticket.
- **Payment unknown.** A lost payment response keeps the operation id and tells the operator to recover that payment. A second tender is not posted for the same id.
- **Print unknown.** A failed or uncertain print says to retry the same ticket and not to send another KOT.
- **Offline.** The last loaded floor can be read. A failed step names the unavailable surface. New orders are not captured without the server.

## Rehearsal limits

The signed-in owner completed the desktop visit above. The browser session then expired, so these checks were not repeated in the signed-in app: invoice history rendering `POS/000000001`, the 390 px cart toggle, kitchen reprint and simulated failure clicks, the shift-close screen for this outlet day, and a correction request on the paid bill.

Waiter, kitchen, cashier, and manager were not signed in on a second outlet or a second terminal. System cashier and manager roles on this database still do not have `billing:checkout` and `payments:collect`, so those roles cannot collect or approve. Owner approval of an owner-requested correction is refused by policy. Two-outlet concurrency, a dropped network during payment, an application restart, and a timed baseline were not run.

## Deployment checklist

- Rehearse pending SQL on a disposable database, then apply the same reviewed set. Do not replay `live_dining_foundation.sql` where dining sessions already exist. Do not apply `restaurant_role_integration.sql`.
- Keep the API pool inside the session-mode limit. This environment appends a maximum pool size of 8 when the connection string does not set one.
- Enable Orders, KOT, Billing, issuance, payments, and settlement together. A partial flag set returns a specific unavailable message.
- Assign every sold dish to an active station for that outlet before send.
- Apply outlet tax policies before checkout. An unconfigured policy returns the tax-policy unavailable message.
- Confirm card and UPI outside the app. Do not turn on a live gateway in this phase.

## Unresolved

- Live QR, Razorpay, and Cashfree order creation and webhook settlement.
- Full offline order capture and sync.
- Counter, takeaway, and delivery sales.
- Pickup tokens and a pickup display.
- Physical printer and KDS certification.
- Cashier and manager financial grants on this database, and the multi-role rehearsal those grants require.
- Signed-in confirmation of invoice history, the 390 px cart, reprint, shift close, and a correction request after the owner session expired.
