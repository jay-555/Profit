# WTR-0 — Delivery, migration and acceptance gates

Base audited: 66288af69e9465613e46209920789e2497be596a. WTR-0.1–0.8 documentation baseline; runtime changes intentionally excluded. Continue in feature/wtr-waiter-workflow with one draft PR, independently reviewable commits, and CI after major phases.

| Phase | Implementation / exit gate |
|---|---|
| WTR-0 | Audit RBAC, dining/customer, orders, KOT, billing; select round/financial strategy; contracts and release gates reviewed |
| WTR-1 | Narrow permission and navigation contract; endpoint/repository enforcement, dormant-grant preflight, role seed parity, deny tests; no broad table/guest/financial grants |
| WTR-2 | Available/occupied table UX, atomic customer+session opening, version and duplicate protection, scoped access, recovery |
| WTR-3 | Reuse menu/cart, modifiers/notes, draft confirmation and separate dispatch recovery; regression of existing POS |
| WTR-4 | Multi-round list, new draft per round, KOT only new items, realtime and concurrency; blocked from live release until WTR-6 |
| WTR-5 | Shared read-only payable calculation, draft vs confirmed, freshness, no issuance side effects, calculation parity |
| WTR-6 | Bill request and cashier queue, additive consolidated billing DDL, legacy compatibility, payment/settlement, late-order and closure rules |
| WTR-7 | Mobile touch UI, sticky cart/payable, keyboard/accessibility, slow-network recovery |
| WTR-8 | Full HTTP, disposable DB, Angular/Playwright integration; authorization, concurrency, legacy regressions |
| WTR-9 | Release review, migration/rollback runbook, manual staging acceptance, CI and explicit deployment approval |

## Migration ordering and safety

[Inventory](../../supabase/migration-inventory.json) distinguishes versioned migrations from pending staged packages. Prerequisites: versioned RBAC (including financial and restaurant roles) -> phase9 dining/customer/order -> employee package where applicable -> KOT -> billing -> payment. Hosted state is unknown; inventory is repository-only. Do not apply pending files directly or assume API restart runs them. Future changes to versioned role grants must follow existing migration policy and dormant-key safeguards. Financial schema change depends on staged billing/payment tables: create a reviewed dependent WTR stage/package rather than an earlier versioned migration that assumes those tables exist. Update inventory validator, stage runner, package fingerprints, rehearsal and ordering gates together when implementation lands.

Rehearse on disposable populated DB and clean baseline; verify collision rejection/transaction rollback, preserve IDs, role assignments, invoice numbers, snapshots, audit records, ledger balances and historical routes. Explicit preflight for hosted schema/version/grants after separate approval. Backup/restore and forward-fix instructions must be reviewed before rollout; never drop issued bills or reverse financial history to roll back. Disable WTR features first on failure, preserve data and legacy POS path, reconcile in-flight requests. Exact rollback SQL is not yet safe to author without approved DDL. No runtime changes in WTR-0.

## Acceptance matrix

| Scenario | Expected result |
|---|---|
| Waiter assigned outlet, available table | one active session and customer link, version updated |
| Concurrent table open | one winner, other refreshes; no duplicate session |
| Occupied table | existing session/rounds; no new session |
| Invalid phone or failed link | no partial session; actionable validation |
| Waiter unassigned/foreign outlet or tenant | forbidden, no records or PII leaked |
| Revoked membership/grant/assignment before write | denied in repository; stale UI cleared |
| Order menu price changed | server validates, explicit stale/conflict recovery |
| Confirm then dispatch response lost | recover same round/dispatch; no duplicate KOT |
| Additional round | only new item lines dispatched, prior immutable |
| Kitchen status | authorized staff update, waiter read only |
| Payable estimate with unserved KOT | estimate visible, issuance blocked |
| Missing calculation data | unavailable, never zero |
| Draft additional items | separate subtotal, not confirmed payable |
| Bill request and new items | snapshot invalidated; cashier must refresh |
| Concurrent issue and order creation | one consistent snapshot; stale/frozen mutation rejected |
| Legacy paid/unpaid bills | preserved number, amount, receipt/history and ledger |
| Consolidated invoice | one invoice includes eligible rounds, no double coverage |
| Payment retry/settlement retry | idempotent, no duplicate ledger or completion |
| Waiter financial mutation, setup or staff changes | forbidden at API and repository |
| Session closure with unresolved rounds | blocked |
| Mobile 360px and desktop | usable controls, no horizontal overflow, recoverable error states |

Existing Orders validation, Phase 9 DB rehearsal and browser smoke must remain green. Add specific waiter/cashier/KDS tests and consolidated-billing test stage, including actual DB-backed assigned roles, invitation/revocation and tenant isolation. Use CI-only disposable endpoint guards. Hosted manual acceptance and deployment require separate authorization.

## WTR-0 review notes

Docs-only phase; no tests added, run or claimed for new runtime behavior. Prior linked chat was not fully retrieved verbatim; this contract follows the approved roadmap in the current conversation. Product assumptions: required mobile in waiter flow, optional name, one invoice per visit, no late additions after issuance, request queue in MVP, no offline writes. Obtain approval or revise these before affected implementation phases. Exact permission strings, route names and DDL are proposed contracts. No hosted state verified.
