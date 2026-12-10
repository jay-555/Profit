# WTR-1.1 — Reserved permission foundation

All six proposed identifiers in the [WTR-0 security contract](wtr-0-security-and-api-contract.md) are now reserved in .NET and separately typed as design-only keys in Angular.

| Identifier | Activation dependency |
|---|---|
| dining:open_session | WTR-1.2 transactional API/repository open authorization and legacy parity |
| dining:customer_read | scoped minimum-data read enforcement and PII review |
| dining:customer_attach | scoped transactional attach, validation and no silent relink |
| dining:payable_read | WTR-5 read-only calculator and scoped query |
| dining:bill_request | WTR-6 idempotent request contract and scoped queue |
| billing:settle | WTR-6 narrow financial completion contract and legacy compatibility |

No new identifiers are added to Permissions.All, Angular Permission, active role grants, role templates, routes, policies, SQL or feature flags. Owner grants remain unchanged. Existing server authorization rejects reserved keys even if present in stored effective grants; regression tests exercise every built-in role and a custom role. Angular tests verify compile-time separation and no active default role grants. This is not a general runtime sanitization of malformed server responses.

Before activation of each key: implement API and transaction-level repository authorization, review dormant custom role/override collisions (including blocked/expired rows), migration sequencing and seed parity, update the active catalogs and appropriate grants together, and rehearse rollback and deny paths. Do not grant broad tables:manage, guests:manage or orders:update merely to enable waiter opening or cashier settlement. No hosted changes. WTR-1.2 must retain current legacy table-opening rights and scope, while specifying separate narrowly scoped customer linking authorization. CI verification required.
