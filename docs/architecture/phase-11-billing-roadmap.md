# Phase 11.1 — Billing architecture and logical database design

Status: proposed, design only. Base: merged PR #158 (7dfe705). Phase 9.15/9.16 remain deferred and mandatory before activation. No hosted DDL or executable migration in this phase.

## Existing integration
Phase 9 restaurant_orders has scoped unique (id,outlet_id,tenant_id), session_id, currency, version and draft/confirmed/cancelled/completed states. restaurant_order_items snapshots price, quantity, tax category, item/variant; modifiers snapshot option prices. KOT tickets are scoped to orders; served is not financial settlement. Tenant payment_cash/payment_upi/payment_debit_card/payment_credit_card flags are acceptance preferences, not payment transactions. Receipt preferences control presentation. Preserve legacy orders/order_payments and KOT tables; no dual writes, repointing or historical backfill without separate ADR.

## MVP and boundaries
One bill per confirmed order, INR only initially, multiple orders per dining session billed separately. Multiple tenders against one bill later; splitting a bill into independent invoices is deferred until explicit allocation design. Owner-only initially, server-authoritative amounts. Cash and externally confirmed card/UPI recording, not gateway processing; no PAN/CVV/UPI PIN or credentials. No automated tax compliance claim, fiscal numbering scheme requires business/legal review. No inventory/accounting integration. Billing does not mutate KOT state. For initial checkout require all dispatched tickets served and reject missing dispatch; any exception for non-kitchen items needs explicit policy. Zero-total bills require explicit audited settlement, not a zero-value payment.

## Proposed logical schema (not executable)
All entities have UUID PK, tenant_id, outlet_id; scoped unique keys and RESTRICT foreign keys. Amounts bigint minor units (paise), bounded nonnegative values, checked arithmetic in .NET; currency inherited from order and immutable. Rate representation integer basis points, rounding rule and calculation version snapshotted. UTC timestamps. No floats.

| Entity | Principal fields and constraints |
|---|---|
| restaurant_bills | order_id, order_version, currency, status (issued/partially_paid/paid/voided), version, bill_number, subtotal_minor, discount_minor, service_minor, tax_minor, rounding_minor (signed), total_minor, issued_by, issued_at; unique order_id for MVP, unique scoped bill_number, scoped FK to restaurant_orders |
| restaurant_bill_lines | bill_id, order_id, order_item_id, item/variant/modifier snapshots, quantity, unit_minor, gross_minor, discount_minor, service_minor, tax_minor, total_minor; unique bill_id/order_item_id; scoped FK to bill including order_id and to existing KOT composite order-item key |
| restaurant_bill_tax_components | bill_line_id, tax code/name, rate_bps, taxable_minor, tax_minor, calculation_version; scoped FK to line |
| restaurant_bill_payments | bill_id, method (cash/upi/debit_card/credit_card), amount_minor > 0, operation_id, external_reference nullable, recorded_by, recorded_at; scoped FK bill; unique scoped operation_id; no card data |
| restaurant_bill_events | bill_id, version, event_type, actor_id, occurred_at, reason, operation_id; unique bill/version; scoped FK bill |
| restaurant_bill_sequences | tenant_id, outlet_id, series, next_number; scoped unique series; allocate transactionally, no reuse |
| restaurant_bill_refunds (later) | payment_id, bill_id, amount_minor, operation_id, reason, actor_id, occurred_at; scoped FK to payment including bill_id; cumulative refunds <= payment |

Receipt snapshots (seller identity, tax registration if applicable, presentation fields) must be stored at issue, not reconstructed from mutable tenant settings. Receipt reprint uses same number and snapshot. Exact fields and numbering rules require review. Bill issuance locks order and verifies expected version, confirmed status, active session and kitchen eligibility. One immutable issued bill per order; void/reissue and post-payment refund state model require separate design before implementation. Do not silently permit a second bill after void.

## Financial and transaction rules
Gross = quantity × (unit price + sum modifier unit prices). Compute from stored order snapshots, never current menu prices or browser totals. Preview is nonbinding; issue recomputes under lock and rejects stale versions. Phase 11.2 must specify inclusive/exclusive tax, discount allocation, service charge taxability, rounding and deterministic remainder distribution. Total = subtotal - discount + service + tax + rounding; line/header sums reconcile. Persist exact calculation inputs and outputs. Bound amounts and overflow, reject negative totals. No default tax rate assumption.

Use existing outlet advisory lock then order then bill then payment locks in consistent order; reauthorize active owner and scope inside transaction. Atomic payment append, balance check, version update and audit event. Paid amount derived from committed payment ledger; reject overpayment and disabled methods; cash tender/change separate from credited amount. Same operation ID and canonical payload/actor returns original result; changed payload conflicts. Persist idempotency evidence, including issue request ID and canonical hash, in final schema. No external network call while holding transaction locks. Payment records immutable; refunds append compensating records. Gateway/webhook integration later requires independent verified event deduplication and reconciliation.

Order completion only in Phase 11.7 after full settlement and kitchen eligibility, atomically with order audit. Until then existing unresolved-order closure guard remains. Session closure requires all orders resolved; no automatic table release on payment. Refunds never silently reopen a table.

## API and UI proposal
Scoped /api/tenants/current/billing: POST preview, POST bills (orderId, expectedOrderVersion, operationId), GET bills/{id}, GET bills/{id}/events, POST bills/{id}/payments (expectedVersion, operationId, method, amountMinor, reference), GET bills/{id}/receipt. Refund/void/complete endpoints deferred. 400 invalid, 401 unauthenticated, 403 denied, 404 foreign/missing resource, 409 stale/duplicate mismatch/invalid state, 503 disabled/unavailable. Owner checkout from confirmed order, itemized preview, review issue, payment entry, balance, receipt; retry same operation on uncertain response, never blindly create new payment. No frontend authority over price or settlement.

## Security and rollout
Proposed Billing:Enabled false by default; require Orders and Kot for initial checkout, payment and completion separately gated. No flag activation in design PR. RLS enabled on every proposed public table, revoke PUBLIC/anon/authenticated table and column privileges; no client policies or security-definer RPC. Backend scoped access only; verify actual writer identity and effective grants. No secrets or payment instrument data in logs. Index scope/status/date, bill children and operation IDs; review lock contention. Candidate DDL only after approved schema design and dependency reconciliation, disposable clean and populated upgrade rehearsals. No hosted changes.

## Delivery roadmap
11.1 architecture/logical schema; 11.2 deterministic tax/discount calculation and candidate DDL; 11.3 preview/issue/read API and UI; 11.4 manual payment ledger; 11.5 multiple tenders (independent split invoices only after allocation ADR); 11.6 immutable receipts/printing; 11.7 settlement and order completion; 11.8 void/refund policy and audit; 11.9 concurrency, authorization, financial property tests and browser integration; 11.10 release gates. Test zero totals, rounding, overflow, concurrent issue/payment, lost response, cross-tenant IDs, disabled methods, immutable history, no premature closure. Phase 9.15/9.16 and Phase 10 hosted acceptance remain mandatory. No implementation or release readiness claimed.
