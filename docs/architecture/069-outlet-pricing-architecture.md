# Phase 9.5a — outlet pricing contract

Status: proposed implementation contract for 9.5b–g; no new schema or pricing behavior in this phase.

## Precedence
| Selection | Effective unit price |
|---|---|
| Item without variants | outlet item price override if non-null, otherwise catalog base |
| Selected variant | outlet variant price override if non-null, otherwise absolute catalog variant price |
| Selected modifier | outlet option price override if non-null, otherwise catalog option price |

Zero is a valid override; null inherits. Variant prices are absolute, not deltas; an item override never changes a variant price. Modifiers are per-unit additions. INR, decimal(10,2) for individual prices, decimal arithmetic on server; line total = quantity * (effective item/variant price + sum of selected modifier prices). No tax, discounts or rounding of invoices in this phase. UI estimates are not authoritative.

## Availability
Active tenant/outlet and authorized actor are mandatory. Category active and unarchived, item unarchived and globally available, outlet item enabled and available. A variant/option must belong to the selected item (option via group) and tenant, be globally available and not disabled/unavailable by its outlet override. Missing override inherits. Outlet true cannot resurrect global false or parent unavailability. Required groups cannot be bypassed by disabling all options; reject customization when no valid selection exists. Existing min/max and unique selection rules remain.

## Persistence and API direction
9.5b/c: candidate scoped outlet_variant and outlet_modifier_option override tables, unique tenant/outlet/catalog ID, composite scope foreign keys with catalog ownership integrity, nullable price, availability flags, audit actor/time, RLS and explicit grants review. Names and DDL to be finalized after schema inspection. Owner-only scoped write API initially; missing override means inherit, explicit reset removes override. Do not expose cross-tenant catalog IDs. Existing clients and existing item overrides remain compatible. No live migration until authorized and verified.
9.5d: shared server-side effective catalog projection used by menu reads, add/customize and confirmation; UI consumes effective prices and availability rather than duplicating precedence. Preserve existing API fields and distinguish base vs effective values.
9.5e: outlet settings UI displays inherited vs overridden values, zero price and reset, availability reasons, required-group impossibility.
9.5f: coordinate catalog writers and order mutations; tenant-wide catalog changes affect all outlets, so outlet-only locking is insufficient. Define common lock order (tenant catalog lock before outlet/order locks), inspect every writer including direct database grants/RLS; no claim of consistency until all paths covered. Consider revision tokens for stale quotes and catalog reads. Confirmation must reject price, availability, tax or selection-rule changes, not silently reprice.
9.5g: verify all rules with disposable DB, two tenants/outlets, API and browser tests, race/rollback and snapshot integrity.

## Order lifecycle
Add and explicit customization resolve current catalog prices and save names, IDs, tax category and unit prices transactionally. Quantity/notes preserve snapshots. Confirmation revalidates against current effective catalog; conflicts require refresh and explicit review. Confirmed orders retain historical snapshots. No automatic repricing or confirmed mutation. Future billing uses saved prices, not live catalog.

## Acceptance matrix
Base 280, outlet item 320, variant 450, outlet variant 480, option 40, outlet option 60: simple item 320; variant 480; two customized units 1080. Without variant/option overrides two units 980. Zero override valid. Global false wins over outlet true. Foreign IDs rejected. Price changes after draft reject confirmation; confirmed totals remain unchanged. Failed replacement rolls back and concurrent same-version edits permit only one success.

## Review finding
Existing Details query selects modifier_option_id but did not populate OrderModifier.ModifierOptionId. Correct reader mapping in this PR so edit preselection and Phase 9.4f assertions can receive catalog IDs. No runtime tests executed. Remaining gates: lockfile, compilation, disposable schema and tests, full browser/HTTP isolation, catalog synchronization. No deployment or live SQL.
