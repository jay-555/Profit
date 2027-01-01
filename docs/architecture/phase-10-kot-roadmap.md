# Phase 10 — Kitchen Order Tickets

Status: proposed implementation contract; no activation or hosted migration approval.
Base: Phase 9 merged PR #154, 0697c25e95ceaa06afe129791bb800b881bd9a2b.
Phase 9.15 security and 9.16 release readiness are deferred, not waived. Phase 10 remains unreleased until these gates and Phase 10 security checks pass.

## MVP workflow
Owner confirms a dine-in draft using Phase 9. Explicit Send to kitchen dispatches confirmed order items, grouped by active outlet kitchen station. Kitchen queue shows ticket number, table/session context, item quantities, variant, modifiers and cooking notes; no payment data. Kitchen operator starts preparation, marks ready; authorized floor operator marks served. Order confirmation and kitchen fulfillment remain separate. Serving does not complete or settle an order. No edits to confirmed items, partial dispatch, void, re-fire, takeaway, printer or payment in MVP.

## Data and transaction contract
Use new restaurant_kot_tickets, restaurant_kot_lines and restaurant_kot_events; do not modify legacy kot_tickets or repoint its foreign keys. Reference restaurant_orders and restaurant_order_items with composite tenant/outlet/order identity constraints; add required unique parent key through reviewed candidate migration. Ticket station must belong to the same tenant and outlet; validate actual station schema before implementing. Resolve routing from catalog at dispatch, reject missing/ambiguous/inactive station atomically; snapshot station label, item name, variant, quantity, modifiers and notes. Preserve source identities and history. Table context derives from current dining session assignments, not a mutable ticket table foreign key.

Dispatch request carries stable dispatch UUID and expected order version. Serialize on scoped order lock; validate confirmed status and active session; all station tickets, lines and initial events commit together. One dispatch per order in MVP, unique order/item line; identical replay returns existing tickets, conflicting replay returns 409. Ticket status queued -> preparing -> ready -> served; version increments with every transition, unique event per ticket/version, actor and timestamp required. Reject stale versions and invalid transitions; no hard deletes. Order status remains confirmed. Future cancellation/checkout must explicitly account for fulfillment; current confirmed cancellation remains disabled.

## API and UI
Proposed scoped routes under /api/tenants/current/kot: POST dispatch, GET tickets (station/status filters, bounded pagination), GET tickets/{id}, POST tickets/{id}/start, /ready, /serve, GET tickets/{id}/events. Require authenticated tenant and active outlet on every request; no client-supplied actor. Return 400 malformed, 401 unauthenticated, 403 unauthorized scope/role, 404 missing scoped entity, 409 stale/invalid transition, 503 unavailable. Initial owner-only integration consistent with Phase 9; kitchen_staff and waiter access requires explicit permission/outlet assignment implementation and tests before activation. UI: order workspace Send to kitchen, kitchen board station filter and queued/preparing/ready lanes, served history, read-only details, clear loading/conflict/recovery states. Realtime invalidation only after commit, reauthorize recipients; polling fallback and reconnect refresh. No sensitive payload in notifications.

## Implementation sequence
| Checkpoint | Deliverable | Acceptance |
|---|---|---|
| 10.1a | Architecture and roadmap (this document) | Review boundaries and deferred gates |
| 10.1b | Catalog station routing and scoped schema design | Verify actual station mappings and constraints; candidate SQL only |
| 10.2 | Domain contracts and transactional dispatch | Idempotency, all-or-nothing, immutable snapshots, concurrent tests |
| 10.3 | Kitchen lifecycle and scoped API | Versioned transitions, audit, permissions, negative tests |
| 10.4 | Order workspace dispatch UI | Explicit dispatch, recover same request, no duplicate tickets |
| 10.5 | Kitchen display board | Station filters, ticket details, start/ready/serve |
| 10.6 | Realtime and multi-terminal recovery | Scoped invalidation, reconnect, stale conflict |
| 10.7 | Integration and security regression | Disposable PostgreSQL, authenticated HTTP, browser tests, isolation |
| 10.8 | Release readiness | Phase 9.15/9.16 and Phase 10 gates; explicit hosted approval |

## Release constraints
Keep KOT feature disabled by default, independent from Orders and realtime flags. No hosted DDL, legacy data changes, migration journal edits, deployment or integration into dev from this branch without separate review. Existing Phase 9 ADR remains proposed; legacy writer inventory, migration provenance, upgrade rehearsal and actual hosted authentication/security remain blockers. Kitchen staff permissions and station routing are not assumed implemented. Billing, taxes, payment, printing, cancellation after dispatch and order completion are future work.
