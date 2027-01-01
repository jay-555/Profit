# Phase 11.4a — Manual payment recording

Proposed implementation contract; no payment endpoint or hosted migration yet. Base PR 160 merged at df72626d3dd0e5a53b88cb2a3ee230f110eef3b3. Dependency audit failed at c913db2 despite passing Orders, database, browser and Angular migration candidate workflows. Angular migration candidate is not proof of applied migration. Retain blocking audit; remediate separately before acceptance.

## Scope
Owner-only INR manual recording of cash or externally confirmed UPI/debit/credit card. No gateway, card credentials, PIN, automated confirmation or refunds. Phase 11.4 accepts one full-balance tender only; partial and multiple tenders deferred to 11.5. Zero-total settlement deferred to explicit audited policy. Payment never completes order or releases table (11.7).

## Contract
POST /api/tenants/current/billing/bills/{billId}/payments: expectedVersion, operationId, method, amountMinor, optional cashTenderedMinor and externalReference. GET payments returns scoped ledger and current balance. Server resolves tenant/outlet/actor; integer paise bounded by calculator maximum. Cash tender >= credited amount; change computed server-side; noncash rejects cash fields. External reference bounded, optional non-sensitive transaction reference only. Reject unknown methods, disabled tenant preferences, stale version, non-issued bill, zero/negative amount and over/underpayment. Do not trust client totals. Explicitly label external payment as manually recorded, not independently verified.

## Transaction
Require Orders, Kot, Billing and new PaymentsEnabled flag for mutation; default false. Existing bill reads independent of issuance flag. Reauthorize active owner in transaction, acquire existing outlet advisory lock, lock order then bill, validate scope and state. Check operation replay before stale version rejection, but after authorization; canonical request hash includes actor, bill, version, method, amount, tender and normalized reference. Same scoped operation and hash returns original committed payment result, changed payload conflicts. Derive balance from ledger, append immutable payment, update bill status/version, append audit atomically. No external calls in transaction. Preserve issued financial snapshots. Review actual existing candidate schema and add separate migration if needed for replay evidence and tender fields; no modification of previously applied migrations.

## Delivery
11.4b: schema reconciliation and pure payment rules/tests.
11.4c: transactional repository and idempotency.
11.4d: authenticated API and independent feature gate.
11.4e: Angular payment entry, explicit confirmation and durable recovery.
11.4f: real disposable DB concurrency, rollback, scope and revocation tests; HTTP and browser tests.
11.4g: exact-head regression and acceptance.

Acceptance: disabled methods, exact balance, cash change, invalid input, replay after lost response, concurrent same/different operation, cross-tenant/outlet access, rollback, no order/table mutation. No hosted activation. Phase 9.15/9.16, Phase 10 hosted acceptance and dependency remediation remain mandatory. No production readiness claimed.
