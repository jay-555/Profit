# WTR-2 consolidated review (PR 170)

Audited base dev e6afac4243c1d55284fa1312e9d71c8a0840dd3d; original head 33731c214167972f3ec0f8c5c8b82b00fc9d29ee, ahead 27 behind 0. Draft; no merge required. Source review, not hosted inspection.

## Scope and acceptance
- 2.1–2.5 floor, selection, scoped opening, customer normalization and occupied-session review implemented behind disabled gates inherited from PR169.
- 2.6 transaction receipt, exact replay, HMAC, scoped locks, in-memory recovery and disposable rehearsal. Reload loses operation identity; manual floor reconciliation required. Fingerprint key must be stable and provisioned before activation; rotation requires explicit compatibility design.
- 2.7.1–2.7.2 customer lookup, unique tenant/phone, atomic creation/link, named/unnamed/new states, POS reuse, concurrent duplicate prevention. POS blank mobile remains allowed by design; mandatory rollout not authorized.
- 2.7.3 scoped retrieval, read-only items/tickets, aggregate subtotal, optimistic rereads, realtime invalidation. Added positive scoped session customer HTTP contract in isolated copied catalog; mandatory TRX now requires three passed fixtures. Added KOT permission loss invalidation and honest first-page label. Full pagination and atomic snapshot not implemented; no final payable claim.
- 2.7.4 transfer/merge/release, capacity, final-member, customer/order/KOT continuity, concurrent operations and deterministic lock/rollback/revocation tests. Existing billing and POS regression retained; fresh CI required.
- All six reserved dining/settlement identifiers remain outside Permissions.All. WAITER_WORKSPACE_READY, SCOPED_OPEN_READY and waiterCustomerLookupReady remain false. Legacy API guards retained; production role seeds unchanged. Local per-actor customer throttle not distributed; evaluate deployment topology before enablement.

## Migration review
Phase9 manifest rehearsal-only sequence: dining outlet integrity, live foundation, assignment foundation/cutover, variant/modifier overrides, order foundation, customer foundation, opening receipts. Receipt is additive backend-only RLS/revoke, composite tenant/outlet FK, unique session, operation PK, 32-byte HMAC, no raw phone/name. Inventory and disposable gate present; hosted schema/grants not verified. No SQL executed against hosted DB. Separate approval required for inventory reconciliation, backup/restore, stable key provisioning, migration and dormant-grant preflight.

## Decision
Review candidate only, not activation-ready. Fresh CI must pass. Outstanding: actual activated browser-to-API-to-DB test, mixed assigned waiter/POS role acceptance, component notification regression, complete pagination/atomic or explicit bounded freshness strategy, durable recovery after reload, distributed throttle if multi-instance, hosted migration preflight, WTR3–9 business and release acceptance. Preserve dark route and all reserved permissions. Do not merge or enable on this audit alone. No hosted migrations, deployment or configuration changes.
