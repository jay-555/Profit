# WTR-0 — Waiter workflow implementation contract

Status: architecture baseline for review; no runtime activation. Audited dev commit 66288af69e9465613e46209920789e2497be596a. PR #164 is merged. This contract supersedes no existing POS, employee, RBAC or billing contracts. Future phases must satisfy their release gates as well as this document.

## WTR-0.1 — Scope and baseline

Waiter signs in to Live Tables in an assigned outlet. Available table: capture mobile number and optional name, seat guests, select menu, review with customer, confirm and send KOT. Occupied table: open current session, inspect previous rounds, add a new round, review and dispatch only its items. Show current order and payable information at all times, with freshness and uncertainty clearly indicated. Bill request hands off to cashier; no waiter invoice issuance, payment collection, discounts, refunds, settings, role administration, or kitchen status mutation.

Reuse current Angular workspace and services, .NET API/application/infrastructure and Supabase schema. No second POS, duplicate pricing engine, standalone waiter database or native app. Voice/QR/offline-first, post-dispatch voids, split/merge financial invoices and AI features are out of scope.

Baseline evidence: [RBAC activation](../../supabase/migrations/20261210000002_restaurant_staff_roles.sql), [desk access](../../frontend/src/app/core/auth/desk-access.ts), [permission handler](../../backend/src/HospitalityOS.Api/Authorization/PermissionHandler.cs). Existing effective grants and outlet assignment are authoritative, not role names. Hosted migration presence has not been checked.

## WTR-0.2 — Dining/customer boundary

[LiveTablesController](../../backend/src/HospitalityOS.Api/Controllers/LiveTablesController.cs) currently requires tables:manage for open/close/ready/transfer/merge/release, guests:read for lookup, guests:manage for attach. [LiveDiningRepository](../../backend/src/HospitalityOS.Infrastructure/Persistence/LiveDiningRepository.cs) repeats tables:manage and guests:manage for customer-bearing opens, then locks the outlet and validates table versions. [Customer persistence](../../backend/src/HospitalityOS.Infrastructure/Persistence/LiveDiningRepository.Customers.cs) normalizes phone and enforces session/customer linkage. Waiter lacks these broad grants.

Introduce narrow operation-specific permissions (proposed names in security contract), not tables:manage or tenant-wide guest administration. Reuse the existing transactional open+customer link path with an explicit operation-specific authorization branch at BOTH API and repository. Legacy owner/table-manager path remains. Validate active assigned outlet, available table, version, guest count, normalized mobile/name. Customer input required for the waiter flow; existing legacy callers retain their current behavior. No arbitrary customer browsing or unscoped phone lookup; if exact lookup is exposed, rate-limit and return only minimum necessary data within approved scope. Never log mobile numbers in telemetry. Occupied session opening is read-only; never create another active session for the table. Session attach/repair, if necessary, is explicit, scoped and cannot replace another linked customer silently.

## WTR-0.3 — Orders and rounds

[Multiple session orders](081-multiple-session-orders.md), [OrderRepository](../../backend/src/HospitalityOS.Infrastructure/Persistence/OrderRepository.cs), [Items](../../backend/src/HospitalityOS.Infrastructure/Persistence/OrderRepository.Items.cs), [OrdersController](../../backend/src/HospitalityOS.Api/Controllers/OrdersController.cs) already support multiple order IDs per session and idempotent creation. Item writes require draft + expected version; confirmation freezes snapshots. Decision: one existing restaurant_orders row per ordering round; no reopening confirmed orders and no separate round table unless a later proven invariant needs one. UI aggregates rounds under the session. New order ID is generated once and persisted through uncertain network responses. Existing drafts can be resumed only under current scoped permission policy; waiter UI must not imply personal draft ownership enforcement that backend lacks. WTR-1 must define and test any narrower draft ownership rule before claiming it.

Round lifecycle: draft -> confirmed -> completed (financial settlement); draft -> cancelled remains separately authorized. KOT lifecycle is independent: queued -> preparing -> ready -> served. No post-confirmation quantity mutations. All price/modifier validation and snapshots use current server path. Cancelled rounds excluded from payable. Existing order events and versions remain authoritative.

## WTR-0.4 — KOT

[KotRepository](../../backend/src/HospitalityOS.Infrastructure/Persistence/KotRepository.cs) permits one dispatch per confirmed order, replaying the same dispatch identity/version/actor; [KOT schema](../../supabase/pending/kot_foundation.sql) uniquely constrains order/station and order item line. Keep these constraints. Additional rounds use new order IDs, so prior KOT lines cannot be duplicated. Explicit customer review precedes confirm and dispatch. Treat confirm and dispatch as separate recoverable steps, not an atomic operation unless implemented later: on ambiguous confirmation retrieve authoritative order; on ambiguous dispatch recover same dispatch ID and version, never create replacement round merely because a response was lost. Show confirmed-but-not-dispatched state; no false success. Current KDS lifecycle and post-commit notifications are reused. KOT state mutation remains kitchen/authorized manager only.

## WTR-0.5–0.6 — Financial architecture decision

See [financial contract](wtr-0-session-financial-contract.md). The existing billing schema has one bill per order and bill-line foreign keys bind to that order; current preview checks served KOT coverage and no issued bill; current completion requires billing:checkout, payments:collect, billing:read and orders:update. Multiple rounds are compatible with ordering/KOT but not automatically with a single invoice. Select an additive session-bill design with explicit covered-order links, preservation of legacy order invoices and a single authoritative session invoice for new WTR sessions. This is a design decision, NOT implemented or migration-ready. WTR-0 approval does not authorize schema rollout. WTR-4/5/6 must pass the financial design gates before enabling multi-round WTR in a live outlet. Do not ship an interim workflow that forces one invoice per round.

## WTR-0.7 — API/security design

See [security contract](wtr-0-security-and-api-contract.md). Extend existing routes only where compatible; proposed endpoints and permission names are not active. All repository reads/writes reauthorize tenant, outlet, actor and effective permission. Keep shared tenant lock before permission evaluation, outlet advisory lock for writers, deterministic resource locks and post-commit events. No scope accepted from mutable client bodies.

## WTR-0.8 — Delivery and acceptance

See [implementation gates](wtr-0-delivery-and-acceptance.md). WTR-0 creates documentation only. Future phase commits maintain default-off release gates and no hosted deployment/migrations without separate approval. CI success on docs is not proof of runtime readiness. Existing POS/cashier workflows and historical invoice retrieval must remain compatible.

Open decisions requiring acceptance before financial implementation: exact additive DDL and compatibility query strategy; policy for legacy already-invoiced rounds; session closure actor/permission; whether guest count is mandatory on waiter UI; read-only payable data contract and tax presentation; product confirmation of bill-request queue and late-order policy. Recommended defaults are recorded in the linked contracts. No schema or permission grants are activated by this PR.
