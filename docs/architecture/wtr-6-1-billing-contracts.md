# WTR-6.1 — Billing contracts and route audit

Baseline a60806e on dev. This document separates current behavior from proposed session behavior. The [coverage policy](../../backend/src/HospitalityOS.Application/Billing/InvoiceCoveragePolicy.cs) has no runtime callers in this phase. No permission, feature flag, schema or HTTP response changes.

## Reproduction and decision

The [WTR-5.6 scenario](../../frontend/e2e/wtr-isolated/waiter-real.spec.cjs) confirms ₹619.50 across two rounds, then successfully issues and pays ₹409.50 for the first order. That is valid legacy behavior. Reusing that endpoint for a consolidated visit would leave ₹210 uncovered. The current database cannot identify consolidated visits. A real failing HTTP test for that mode therefore requires the disposable schema in 6.2.

The [paired tests](../../backend/tests/HospitalityOS.Application.Tests/InvoiceCoveragePolicyTests.cs) use the checkout calculator and the same tea and coffee prices. Legacy checkout selects one order. Consolidated mode rejects an order target even if only one order exists. The session target covers all confirmed rounds in stable ID order with their versions. Draft, completed, already covered, empty, unserved and inconsistent snapshots block issuance. Cancelled rounds are excluded. A zero or missing total cannot authorize settlement.

## Ownership of mode and scope

Proposed default for 6.2: persist the immutable mode when the server opens the session. Existing visits and ordinary openings remain legacy. Only an explicitly enabled scoped opening may create a consolidated visit. A waiter joining a legacy visit must see its existing mode. Do not convert it or offer consolidated issue. A retry returns the original mode. Moving or linking tables preserves session identity and billing mode. Reject combinations that would cross sessions or modes.

Read tenant, outlet, user and effective grants from authenticated context. Load mode and complete order coverage from the database. Never accept mode, served flags, coverage, prices or authorization from the client. Unknown mode or ambiguous backfill fails closed. Turning off new openings must not strand existing invoices or permit legacy issuance for a consolidated visit.

## Route decisions

Paths below are relative to `/api/tenants/current`. All require active membership and outlet scope. Apply permissions in both HTTP and repository code. Proposed routes are not registered yet.

| Existing route | Current behavior and permission | Required consolidated behavior |
|---|---|---|
| POST live-tables/{table}/open and open-scoped | tables:manage or scoped tables:read plus dining:open_session and dining:customer_attach | Store mode with session and opening receipt. Resolve replay first. |
| POST live-tables/{table}/transfer, merge, release | tables:manage changes assignments | Preserve one session and invoice identity. Never multiply totals by table count. |
| POST orders | orders:create. Waiter checks and optional draft guard follow identity replay | Apply the session freeze and draft rules to POS, custom roles and direct calls too. |
| POST orders/{id}/items, PUT item or customization, DELETE item | orders:update, draft version checks | Lock and recheck the session before updating. Invalidate any current request on commit. |
| POST orders/{id}/confirm or cancel | orders:update or orders:cancel. Confirmation checks reviewed subtotal for waiters | Preserve acknowledgment, versions and draft-only cancellation. Reject frozen changes. |
| POST kot/dispatch and kot/tickets/{id}/start, ready, serve | kot:create or kot:update_status | Preserve one dispatch per order. Require nonempty item coverage by current-version tickets, all served, for issue. Refresh readiness on transitions. |
| GET dining/sessions/{id}/payable | tables:read, orders:read, dining:payable_read. Read-only estimate includes unserved rounds | Keep drafts separate. After issue switch to permitted invoice status and ledger balance. Never recalculate an invoice. |
| POST billing-preview | billing:read, calculator for supplied setup inputs | Never use this output as an invoice preview or fingerprint. |
| POST billing/preview and billing/bills | billing:read plus billing:checkout. Reads one order, issues one immutable invoice | Refuse order-level targets for consolidated visits before number allocation. Preserve authorized operation replay. |
| GET billing/bills, billing/orders/{id}/bill, billing/bills/{id}, events and receipt | billing:read. History joins one order. Receipt uses stored snapshots | List one row per invoice. Every covered order resolves to it. Keep original line provenance and old snapshot readers. |
| GET or POST billing/bills/{id}/payments | billing:read, plus payments:collect for recording | Resolve coverage before locking. Use the same ledger. Do not permit an order-only payment against part of a session invoice. |
| POST billing/orders/{id}/complete | billing:read, billing:checkout, payments:collect and orders:update | Legacy only. Reject single-round completion of consolidated coverage. |
| POST live-tables/{table}/close and ready | tables:manage. Close rejects unresolved orders and moves linked tables to cleaning | Verify settled coverage, no unpaid balance or unresolved request. Keep ready separate. |

## Proposed request and response contracts

| Route | Inputs and grants | Success |
|---|---|---|
| POST dining/sessions/{id}/bill-request | operationId, expectedRevision. Waiter read grants plus dining:bill_request | Request ID, revision, status and readiness. One current request per visit. No invoice number. |
| GET billing/bill-requests | Outlet-scoped paging. billing:read and billing:checkout | Request ID, session, tables, revision, age and blockers. Exclude customer history. |
| POST billing/sessions/{id}/preview | Request ID and expectedRevision. billing:read and billing:checkout | Ordered coverage, lines, tax components, INR minor units and fingerprint. No writes. |
| POST billing/sessions/{id}/issue | Same grants, request ID, operationId and preview fingerprint | One bill ID, number, coverage, financial snapshots and version. |
| POST billing/sessions/{id}/settle | Bill ID, expectedBillVersion, operationId. billing:read, billing:checkout, payments:collect and billing:settle | Immutable settlement receipt and all resulting order versions. No general orders:update grant. |

The estimate revision covers order versions and calculation inputs. Bind the preview fingerprint additionally to tenant, outlet, session, mode, request, sorted coverage, full line snapshots, tax and receipt policy, eligibility and totals. Recompute under locks. A changed round invalidates the request. A kitchen transition alone changes readiness. Issue requires a fresh eligible preview.

Use 401 for missing identity, 403 for denied access, scoped 404 for missing resources, 400 for malformed input, 409 for stale revision, wrong mode, pending kitchen work, duplicate coverage or conflicting retries, and 503 for unknown mode, unavailable policy or inconsistent reads. Return a stable machine code. Never return a guessed balance.

## Transaction and compatibility gates

1. Reauthorize in the transaction. Acquire the existing outlet lock. Resolve operation replay before mutable eligibility. Bind operation ID to scope, actor, action and canonical payload hash. Exact retries return the original receipt. Changed payloads conflict. Deny revoked actors even for replay.
2. Standardize lock order across creation, issue, payment, settlement and closure before enabling the new paths. After the outlet lock take session, ordered order IDs, then bill and ledger locks. Re-read eligibility after locks. If creation wins, the preview is stale. If issue wins, every creation route must reject the frozen visit.
3. The current header requires a unique order ID and bill lines reference that header/order pair. Review composite scope keys for covered orders and original items, plus uniqueness preventing cross-mode double billing. Update history joins, receipt deserialization and the estimate invoice lookup together. Backfill without changing issued snapshots or operation identities.
4. [PaymentCalculator](../../backend/src/HospitalityOS.Application/Billing/PaymentCalculator.cs) requires paid=0 and the entire amount. [Recording](../../backend/src/HospitalityOS.Infrastructure/Persistence/BillingRepository.Payments.cs) accepts only issued bills, locks one order and writes paid unconditionally. The schema allows partially_paid. In 6.5 implement session-only partial collection with exact remaining balance, method validation, version increments and one event per accepted payment. Test ₹400 cash, replay, ₹219.50 UPI and simultaneous overpayment. Preserve legacy full-payment rules.
5. [Settlement](../../backend/src/HospitalityOS.Infrastructure/Persistence/BillingRepository.Settlement.cs) currently completes one versioned order. For consolidated bills verify exact paid ledger, positive total, matching order versions and complete served coverage. Commit every order and event together or none. Notify only after commit. Keep manager closure separate.

## Gate for 6.2

Review the proposed opening rule and late-order policy before DDL. Add a disposable session-mode fixture alongside the unchanged legacy case. Demonstrate the partial-issue failure against the old path, then prove both preview and issue reject it with no bill, line, sequence or event mutation. Test an unmapped session, two competing cashiers, a late POS draft, revoked assignment, cross-outlet requests and rollback on a populated legacy database. Keep hosted migrations and reserved grants disabled.
