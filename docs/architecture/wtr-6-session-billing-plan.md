# WTR-6 — Session billing and settlement plan

Planning baseline [PR #173](https://github.com/jay-555/Profit/pull/173), merged into dev at a60806e. This is a proposed sequence. Production activation, hosted changes and deployment remain separate decisions.

## Outcome to demonstrate

One dining session can span several tables and several rounds. A waiter requests a bill. A cashier reviews a fresh total, issues one invoice and records payment. Settlement completes every covered order together. An authorized manager closes the session, moving linked tables to cleaning. Ready remains a separate action.

Use the [WTR-5 fixture](wtr-5-6-acceptance.md) as the acceptance case. The first order totals ₹409.50. Two additional teas initially contribute ₹200 only to the draft subtotal. After confirmation the estimate becomes ₹619.50. Until the second round is fully served, issuance must fail. Once eligible, one invoice covers both orders for 61,950 paise. A ₹400 payment leaves ₹219.50. Retrying it changes nothing. The remaining payment clears the balance, and settlement completes both orders exactly once.

## Decisions proposed for review

- Mark participating sessions explicitly on the server at opening. Never infer the billing mode from the screen, current staff role, number of rounds, or presence of a request. Existing sessions stay on the legacy path. Do not silently convert a session with a historical bill.
- Permit a request for confirmed rounds while food is still being served. Block requests with unresolved drafts or no confirmed items. Show why issuance is waiting. Kitchen status alone should refresh eligibility without changing prices.
- Allow additional ordering until issuance. A changed round or tax policy makes the previous request stale. Require a fresh request and cashier review. Once issued, reject any new round or financial edit for that session across waiter, POS and direct API paths.
- Keep settlement and closure separate. Retain current manager/owner closure authority. Defer refunds, post-issue additions, split invoices and reopening. Multiple payments against one bill require WTR-6.5 changes to the payment calculator and repository. Today both require full payment in one operation.

## Delivery order and exit tests

| Step | Deliverable | Required evidence |
|---|---|---|
| 6.1 | Audit every order creation, mutation, issue, payment, receipt, settlement and closure path. Specify ownership of session billing mode, permission matrix, operation IDs, revision and error contracts. | A failing regression reproduces partial legacy billing in session mode. A separate legacy case preserves single-order checkout. Review the mode and late-order decisions before DDL. |
| 6.2 | Design and rehearse additive storage for billing mode, requests, bill scope and covered orders. Introduce the cross-path safeguards before exposing any session UI. | Clean and populated disposable databases pass integrity, collision, backfill and rollback checks. No legacy invoice or session-mode order can be billed twice. |
| 6.3 | Implement the waiter request and outlet-scoped cashier queue with stale, waiting, ready and issued states. | Two devices create one current request. The same retry returns its receipt. Revoked, foreign-outlet and unauthorized reads or writes fail. A request allocates no invoice number. |
| 6.4 | Share the session snapshot and tax calculator between estimate, cashier preview and issue. Write a single immutable invoice, lines, coverage and event atomically. | Preview and issuance match for identical inputs. Draft, missing ticket, unserved, changed price policy, closed or stale state blocks issuance. Race tests cover competing cashiers and new rounds. |
| 6.5 | Adapt history, lookup, receipt, print and existing payment ledger to both bill scopes. | Every covered order resolves to the same bill. Partial, exact, duplicate and excessive payments behave correctly. Existing paid and unpaid receipts and totals remain unchanged. |
| 6.6 | Implement narrow cashier settlement and strengthen linked-table closure checks. | Recheck exact ledger, served coverage, versions and all outstanding rounds. All completion events commit together or none do. Unpaid or incomplete sessions cannot close. |
| 6.7 | Connect waiter request status, cashier review, payment, settlement and manager handoff. | 360 px mobile and desktop flows handle reconnects, stale estimates, interrupted responses and permission changes without showing an unverified balance. |
| 6.8 | Run full acceptance, review artifacts and record a release decision. | Orders validation, browser smoke, database rehearsal and the new session billing scenario pass on the final commit. Verify actual execution and SQL assertions, including the legacy fixture. |

## Technical constraints

**Coverage and data.** The [billing schema](../../supabase/pending/billing_foundation.sql) requires one unique order on the bill header and ties lines to that same order. Review the exact foreign-key transition before implementation. Model a scoped bill-to-order association with original versions, unique coverage per order, and one session invoice per covered session. Preserve each item's source order. Backfill legacy links without renumbering or recomputing historical bills. Preserve existing bill IDs, immutable receipts, tax snapshots, payment records and audit events.

**Consistency.** Reuse [authorization and outlet locking](../../backend/src/HospitalityOS.Infrastructure/Persistence/LiveDiningRepository.cs). Lock the session and relevant orders in deterministic order, then re-read eligibility inside the write transaction. If creation wins, issue must reject the stale preview. If issuance wins, creation must fail. Apply the rule even if the browser omits the waiter flag. Reauthorize retries before returning a prior result. Reject operation ID reuse with changed inputs. Retrieve authoritative status after an ambiguous response.

**Pricing.** Extend the [session calculator](../../backend/src/HospitalityOS.Application/Billing/SessionPayableCalculator.cs) to supply the full line calculation for issue. Never add individually rounded invoices or use paginated UI totals. Preserve confirmed snapshots. Separate the estimate revision from a cashier preview fingerprint that also binds coverage, eligibility and receipt policy. After issuance, use the invoice and verified ledger for totals and outstanding balance.

**Authorization.** Follow the [security contract](wtr-0-security-and-api-contract.md). Enforce scoped membership and effective permissions at HTTP and repository boundaries. Review reserved dining:bill_request and billing:settle, role seeds, custom roles, overrides and dormant grants. Waiters cannot access the cashier queue or financial mutation routes. Do not grant general order editing for settlement.

**Rollout.** Package schema changes after the staged billing and payment dependencies. Update the inventory, validator, fingerprints and disposable runner together. Rehearse feature disablement and recovery with in-flight requests and issued bills. Preserve financial records and the ability to service existing invoices. Never switch a partially billed session back to legacy issue on rollback.

## WTR-6.1 findings

See the [route audit and billing contracts](wtr-6-1-billing-contracts.md). The coverage policy is executable in isolation. Repository enforcement requires persisted billing mode in WTR-6.2.

## Original implementation brief

Start with 6.1. Trace [order creation](../../backend/src/HospitalityOS.Infrastructure/Persistence/OrderRepository.cs), [issue](../../backend/src/HospitalityOS.Infrastructure/Persistence/BillingRepository.Issue.cs), [payment](../../backend/src/HospitalityOS.Infrastructure/Persistence/BillingRepository.Payments.cs) and [settlement](../../backend/src/HospitalityOS.Infrastructure/Persistence/BillingRepository.Settlement.cs). Produce the route-by-route decision table and paired legacy/session test fixtures before any schema or production permission change.

## WTR-6.2 rehearsal notes

The [candidate](../../supabase/pending/session_billing.sql) follows payment recording. Install it before deploying the changed billing preview query, which reads dining_sessions.billing_mode. No hosted rollout is authorized. Existing rows and ordinary openings default to legacy. Keep session opening disabled until the entire checkout path can serve the visit.

The header uses mutually exclusive order and session references. The database captures coverage at insert, so the future session writer must lock and validate the request, served tickets, order versions and prices before inserting the header. Compare returned coverage against the preview before committing lines and events. The billing_revision counter serializes admission and issue. It does not replace the payable revision. WTR-6.3 must coordinate request creation with order changes and invalidate requests on item edits, confirmation and cancellation. WTR-6.4 must check readiness and reject stale previews.

The [populated gate](../../supabase/tests/session_billing_gate.sql) rolls back its fixture and schema together before a clean install. After live financial writes, preserve coverage, mode and ledger data. Disable new session openings and keep existing visits serviceable. Never reverse the migration by dropping coverage or converting modes.

Local verification used PGlite with simplified outlet and table prerequisites and the actual dining, assignment, order, kitchen, billing and payment candidates. Full PostgreSQL integration, multi-connection races and browser checks remain open before rollout.

## WTR-6.3 request and queue

Both endpoints require Billing:SessionRequestsEnabled in addition to the estimate flags. The default is off. Waiter grants remain reserved. Do not activate session openings yet. Rebuild disposable databases from the updated pending candidate.

- POST /api/tenants/current/dining/sessions/{sessionId}/bill-request takes operationId and expectedRevision from the current estimate. Reuse the same operation ID for network retries. Each actor receives their original receipt, even after the shared request changes state.
- GET /api/tenants/current/billing/bill-requests accepts offset and limit (1–50). The response includes current table IDs and request state for open visits, pending first. Stale requests require a new estimate and operation. A kitchen transition refreshes readiness without changing the financial revision.
- The queue recomputes pending estimates within a repeatable-read snapshot. Issue must independently recheck the revision, scope, kitchen status and policy under locks in WTR-6.4. A ready queue entry never authorizes issuance.

Local checks covered sequential device submissions and receipt replay in PGlite. Run simultaneous connections, revoked assignment and foreign-outlet HTTP tests in the isolated integration environment before enabling access.

## WTR-6.4 consolidated preview and issue

The cashier routes under /api/tenants/current/billing/sessions/{sessionId} require billing read and checkout permissions. Billing:SessionCheckoutEnabled defaults off and depends on the request flags. Keep it disabled while payment, receipt and history readers still assume a single order.

1. POST preview with requestId and expectedRevision. The server checks the active visit, confirmed rounds and served tickets at the current order versions. It computes the whole checkout once and binds coverage, line snapshots, totals and seller layout to the cashier preview fingerprint.
2. POST issue with requestId, operationId and previewFingerprint. Retry the identical operation after a lost response. A successful first issue returns 201. An authenticated replay returns the original stored session invoice with 200. A changed preview requires fresh review.
3. The header trigger captures order versions. The writer compares these with the preview before storing lines, tax components and the issue event in the same transaction. Session invoices use the SessionInvoice key in policy_snapshot. Legacy IssuedResult readers require a separate session path before rollout.

Local verification used the checkout calculator and isolated PostgreSQL SQL statements in PGlite. Full API replay, competing connections, concurrent order admission and permission revocation still need the disposable integration environment.

## WTR-6.5 session payments and receipts

The existing bill payment endpoint accepts a positive portion of the verified outstanding balance for consolidated invoices. Legacy checkout still requires the entire balance. Use a fresh operation ID for each installment and reuse it only for retries of that same payment. The stored receipt reports the remaining balance at that operation. Always reload the ledger for the current balance.

Session bills expose sessionId, coverage and sourceOrderId on lines. The single orderId and orderVersion are null. Lookup by any covered order returns the same bill. History lists one row per invoice. Receipt reprints use the stored financial and seller snapshots plus the verified ledger. Cash change is tender less the installment amount.

Keep session opening and checkout disabled until settlement and the full browser rehearsal are complete. A paid invoice does not authorize individual order completion or release tables. WTR-6.6 must verify payment and coverage together before completing all covered orders.

## WTR-6.6 settlement and closure

POST /api/tenants/current/billing/sessions/{sessionId}/settle accepts billId, expectedBillVersion and operationId. Use the latest ledger version. Persist the operation ID before submission and retry the exact payload under the same actor. The server checks billing read, checkout, payment collection and the reserved billing:settle permission on every attempt. Billing:SessionSettlementEnabled defaults off and also requires the existing settlement, orders, kitchen and billing flags.

The transaction verifies the positive paid invoice, each payment and remaining balance, the issued request, covered versions, source lines and served tickets. It writes all completion events and one immutable receipt. Settlement preserves the payment version and occupied table assignments. Manager closure verifies the settled versions and ledger again before releasing the group to cleaning. Empty or cancelled-only visits may close without settlement when no bill or pending request exists. Legacy checkout is unchanged.

The disposable SQL gate covers split payments, stale and missing tickets, event collision rollback, exact retry, actor and outlet isolation, closure and two linked tables. The linked-table fixture exercises SQL transitions. Full authenticated API, browser and independent-connection race tests remain pending.

## WTR-6.7 waiter and cashier screens

The waiter workspace reads request status separately from the payable estimate. GET dining/sessions/{id}/bill-request returns only the authorized session state and revision. A legacy or closed visit has no request action. Request retries use the same user, tenant, outlet, visit and revision. The server remains authoritative for empty drafts, kitchen readiness and eligibility.

For isolated rehearsal only, enable SESSION_DESK_READY in invoice-history.component.ts and the existing waiter workspace and scoped opening switches. The server switch Billing:Policies:{tenantId}:{outletId}:SessionOpeningEnabled applies only to new scoped openings in that outlet. Do not enable this switch unless all session checkout, payment and settlement dependencies and grants are available. Opening retries retain the original session. No production role grants changed.

1. Open a scoped visit as the waiter and request a bill after confirming all drafts.
2. Under Invoice history, choose View bill requests. Review the table labels, confirmed rounds, GST and total. Confirm issuance once. After an interrupted response refresh the queue before retrying.
3. Open the issued invoice, record each installment and verify the ledger. Use Invoice details and receipt for printing. A paid session can be settled by an authorized cashier. A stale row needs a fresh waiter request.
4. The settlement handoff lists the linked tables. A manager opens Live Tables and closes the group separately. Cleaning and ready remain distinct.

WTR-6.8 must verify both disabled and enabled wiring, browser role changes, interrupted issue and settlement, linked-table closure and the unchanged legacy scenario against the full disposable database. Component tests use HTTP fixtures and do not establish production readiness.
