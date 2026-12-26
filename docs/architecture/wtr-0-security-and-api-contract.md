# WTR-0 — Security and API contract

Design-only. Names and routes below are proposed, not live. Baseline: [Permissions](../../backend/src/HospitalityOS.Domain/Constants/Permissions.cs), [RolePermissions](../../backend/src/HospitalityOS.Domain/Authorization/RolePermissions.cs), [LiveTablesController](../../backend/src/HospitalityOS.Api/Controllers/LiveTablesController.cs), [LiveDiningRepository](../../backend/src/HospitalityOS.Infrastructure/Persistence/LiveDiningRepository.cs), [OrderSettlementController](../../backend/src/HospitalityOS.Api/Controllers/OrderSettlementController.cs).

## Least privilege

| Capability | Proposed requirement | Default waiter |
|---|---|---|
| Read assigned floor | tables:read | yes (existing) |
| Seat available table with customer | dining:open_session (new), tables:read | yes after enforcement |
| Read scoped customer/session details | dining:customer_read (new) | yes after enforcement |
| Link customer to current session | dining:customer_attach (new) | yes after enforcement |
| Read menu, orders | menu:read, orders:read | yes (existing) |
| Create/update/confirm drafts | orders:create / orders:update | yes (existing; preserve draft checks) |
| Dispatch/read KOT | kot:create / kot:read | yes (existing) |
| View estimated payable | dining:payable_read (new) | yes after enforcement |
| Request bill | dining:bill_request (new) | yes after enforcement |
| Read request queue | billing:read plus scoped cashier/manager capability as designed | no waiter-wide queue |
| Issue invoice / collect payment | billing:checkout / payments:collect | no |
| Complete paid session/round | narrow billing:settle (new) plus financial grants | no |
| Table configuration, group/transfer/release, close/ready | existing tables:manage or separately approved narrow closure permission | no |
| Guest administration, employee roles, discounts/refunds, kitchen status | existing permissions | no |

Existing owner and manager rights are preserved; cashier gets only a narrowly enforced settlement capability when appropriate, not general orders:update. Do not activate any new permission until domain catalog, SQL grants, application/repository enforcement, frontend and regression tests land together. New grants must not silently activate previously stored dormant keys; preflight custom roles and overrides, fail closed on collisions, preserve membership IDs and revisions, ensure future tenant seeding. Explicitly evaluate any change to owner grants derived from Permissions.All. Never use role name as authorization fallback; effective permissions and active membership are required.

## Proposed interfaces

Existing paths are reused where authorization and response contracts remain compatible. All scoped APIs take trusted tenant/outlet from headers and resolved context, actor from identity; no client-supplied actor or authoritative amounts.

| Operation | Contract |
|---|---|
| GET live-tables / selected table | existing scoped read; expose only needed session data |
| POST live-tables/{id}/open | existing table version, guest count, customer phone/name; narrow waiter path, legacy path retained |
| PUT live-tables/sessions/{sessionId}/customer | existing attach; narrow scoped permission, no silent relink |
| POST customers/lookup | avoid exposing broad lookup; exact scoped minimal lookup only if required |
| GET orders/session/{sessionId} | existing paging and immutable order round list |
| POST orders, item writes, confirm | existing order ID, expected version, server validation and recovery |
| POST kot/dispatch | existing order ID, dispatch ID, expected version |
| GET dining/sessions/{sessionId}/payable | proposed minimal read-only session estimate: currency, confirmed totals, draft subtotal separately, payment/issued state, calculation version, revision/freshness |
| POST dining/sessions/{sessionId}/bill-request | proposed idempotent request ID, expected session snapshot; no invoice side effects |
| GET billing/bill-requests | proposed outlet-scoped paged cashier queue |
| POST billing/sessions/{sessionId}/preview and issue | proposed separate financial endpoints, explicit covered-round snapshot; legacy order endpoints retained |
| POST billing/sessions/{sessionId}/settle | proposed narrow completion, only verified payment and KOT coverage |

Use 401 for missing identity, 403 for denied membership/grants/scope, scoped 404 for absent resource, 400 invalid request, 409 version/eligibility/idempotency conflicts, 503 disabled/unavailable. Preserve existing response conventions where compatible. Read-only payable must not allocate invoice numbers, write bills, mutate payment, or bypass actual issuance gates.

## Transaction and revocation

Reuse existing shared tenant lock before effective permission evaluation; owner and non-owner semantics stay intact. Non-owner requires active assigned outlet. Writes serialize on existing outlet advisory lock, then deterministic session/order rows. Reauthorize inside repository after acquiring appropriate locks. Same idempotency key with different payload, scope or actor conflicts; replay after revocation is denied. No direct client writes to private schema. Publish only after commit. Invalidate Angular contexts on tenant/outlet/user change, permission revocation or assignment revocation; no stale cache across scope. UI navigation hides forbidden controls but never substitutes for authorization. Do not broaden realtime channels to expose customer PII.

## UI boundary

Waiter default Live Tables; create guided waiter presentation using current menu, cart, customer and realtime services. Cashier POS, owner/admin setup, KDS and existing invoice history stay intact. Use permission checks for each action, not a role-name-only branch; role can choose layout/landing preference. No offline queued writes in MVP.
