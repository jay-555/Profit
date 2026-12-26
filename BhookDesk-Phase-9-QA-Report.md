# BhookDesk Phase 9 QA and release-readiness report

**Release recommendation — NOT READY — BLOCKING ISSUES**

The exact Phase 9 commit built, its ordinary automated suites passed in CI, and both opt-in PostgreSQL fixtures passed locally. The target database catalog and migration history remained inaccessible. Authenticated browser, HTTP and two-terminal SignalR workflows remain unverified. No fixes, schema changes, flags or deployments were made to the target environment.

## 1. Scope and environment

- Repository `jay-555/Profit`, branch `feature/phase-9-orders`, tested commit `f5b6b15a63136f1f7d0ce7f57e14c089895c3757` (PR #124).
- Base `origin/dev` at `0068fa63375dbbd1e84a5b9b9d08a73e0ca230d7`. Phase 9 was 138 commits ahead and zero behind. The diff contained 140 files, 3,530 insertions and 84 deletions.
- Local exact-commit tests ran in a detached Windows checkout. The existing browser server at port 4200 was associated with a dirty working tree. Its served SHA was unverified and it was excluded from exact-commit results.
- The exact-commit API ran on loopback port 5199, with migrations disabled and a placeholder loopback database connection. Anonymous HTTP and hub checks exercised the real middleware without access to business data.
- A separate password-protected PostgreSQL 18 cluster used synthetic auth stubs and one fixture owner/tenant. The test suite created its own synthetic outlets, menu and orders. The process stopped after testing. This validates repository SQL and test gates without validating Supabase Auth or the deployed Data API.
- Target BhookDesk project `zrewafkyzkcprytihcpv` denied catalog SQL and migration history through the connector. The local API configuration did not establish a verified match for that project. No other project was accessed.

## 2. Implemented feature inventory and traceability

| Feature | Implementation evidence | Checks |
| --- | --- | --- |
| Owner identity and scope | Tenant and outlet middleware, owner and tenant:manage authorization, scoped repository queries | C01–C02, O01–O02, P02–P03 |
| Live floor and grouped sessions | /live-tables, LiveTablesController, LiveDiningRepository, open/close/ready/transfer/merge/release | D01–D02, K01, L01 |
| Order workspace and drafts | /orders/session/:sessionId, order workspace store and APIs, scoped idempotent creation, list/detail/session pagination | E01, I01, O01–O02 |
| Catalog / customization | Effective menu prices, variants, stable modifier choices, outlet overrides, availability checks, item quantity/notes/removal/customization | F01–H01 |
| Pricing and history | Server pricing, snapshots, versioned confirmation/cancellation, order events and activity timeline | G01–J01, L01 |
| Session-order integration | Batched summaries, multiple orders, transfer/merge/release retaining session identity, close guard | D01, K01, L01 |
| Realtime | Shared /hubs/live-tables endpoint, scoped table/order subscriptions, post-commit notifications, reconnect/reload behavior | C01, M01–M02 |
| Release controls | Orders:Enabled, OutletPricing:Enabled, Realtime:OrdersEnabled and live-table notification gating; confirmed cancellation has a separate gate | I01, M02, Q01–Q05 |
| Phase milestones and PRs | PRs #77–#91 cover customization/pricing/summaries; #92–#103 session integration/cancellation/audit; #104–#111 realtime; #112–#124 regression and validation | A01, Q05 |

### HTTP contract map

All 22 controller operations use the current tenant and validated outlet context. Expected application status can vary by operation, flags and resource state. Anonymous rejection was exercised only for the six routes in C01.

- `/api/tenants/current/live-tables` — GET list and GET by ID. POST by table ID for open, close, ready, transfer, merge and release. Versions and operation-specific data protect mutations.
- `/api/tenants/current/orders` — POST create, GET list, GET detail, GET events, GET by session, POST session summaries, GET effective prices, POST modifier validation, POST add item, PUT update item, PUT customize item, DELETE item, POST confirm, POST cancel. Request DTOs carry scoped identifiers, version, quantity, customization or reason as applicable.
- `/hubs/live-tables` — the shared SignalR hub. HTTP negotiation auth passed. Actual subscription lifecycle, delivery and user-session revocation were not verified over a network.

## 3. Database compatibility

| Schema group | Expected dependencies | Validation result |
| --- | --- | --- |
| Identity and outlet | tenants, tenant_members, outlets, staff_outlet_assignments | Disposable schema installed, owner fixture authenticated at repository boundary. Hosted history, exact grants and data unverified. |
| Dining configuration and state | dining_areas, dining_tables, live_dining_tables, dining_sessions, dining_session_table_assignments | Disposable constraints, indexes and legacy open-table index cutover supported the lifecycle/concurrency fixture. Existing hosted backfill unverified. |
| Catalog | menu_categories, menu_items, menu_item_variants, modifier_groups, modifier_options, outlet_menu_items, outlet_variant_overrides, outlet_modifier_overrides | Disposable candidate schemas and pricing test paths executed. Hosted catalog shape and data compatibility unverified. |
| Phase 9 order storage | restaurant_orders, restaurant_order_items, restaurant_order_item_modifiers, restaurant_order_events | Disposable order release gate passed. Source defines scoped FKs, uniqueness, status/value checks, and numeric(10,2) item and modifier prices. |
| Orders V1 coexistence | orders, order_items, order_item_modifiers, order_events, order_payments, kot_tickets | Reported in the brief. Actual hosted definitions, history and dependencies could not be verified. Phase 9 repository queries use restaurant_orders family. |

The disposable run applied files by filename with psql. It did not prove that the versioned migration runner can process duplicate version identifiers. The test cutover removed the local legacy open-table index only after installing live assignment constraints. The hosted migration plan needs actual journal entries, compatibility checks, a backfill plan, and recovery/rollback review before any changes.

## 4. Execution tracker

Counts are for the rows below. Suite case counts and end-to-end workflow counts are independent.

| PASS | FAIL | BLOCKED | NOT RUN | NOT IMPLEMENTED | NOT APPLICABLE |
| --- | --- | --- | --- | --- | --- |
| 22 | 1 | 9 | 2 | 2 | 1 |

| Test ID | Module | Scenario | Expected result | Actual result | Status | Severity | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A01 | Repository | Fetch and compare exact head | Identify tested delta | 138 ahead, 0 behind; 140 changed files | PASS | — | Git fetch and three-dot diff |
| A02 | Runtime provenance | Identify browser deployment SHA | Exact tested head known | Existing port 4200 checkout had local edits; served build provenance unknown | BLOCKED | High | Git status and browser timeout |
| B01 | BhookDesk database | Catalog access and migration history | Read metadata for named project | Connector rejected both calls | BLOCKED | High | Project zrewafkyzkcprytihcpv, MCP -32600 |
| B02 | Disposable schema | Apply baseline and candidates in review order | Schema builds on fresh PostgreSQL | All 10 baseline SQL files and 8 candidates executed with psql, plus local cutover | PASS | — | PostgreSQL 18, synthetic fixture only |
| B03 | Migration tooling | Check baseline version uniqueness | Each migration has one unique version | Two SQL files share 20261205000003 | FAIL | High | Repository migration filenames |
| B04 | Existing data | Compare V1 and Phase 9 schemas and records | Compatibility and preservation proved | Target metadata inaccessible; baseline sandbox had synthetic data | BLOCKED | High | B01 |
| C01 | Authentication | Anonymous auth, floor, order list/create/prices and hub negotiate | 401 across all six | Six HTTP 401 responses | PASS | — | Isolated exact-commit API on port 5199 |
| C02 | Authentication | Owner login, bad credentials, refresh, expiry, logout and protected routing | Correct login and session behavior | Browser control timed out; no approved isolated owner browser session | BLOCKED | High | Browser tool and auth prerequisites |
| D01 | Live Tables | Scoped lifecycle, transfer, merge, release and closure | Valid transitions persist; invalid transitions rejected | Fixture passed including capacity, stale versions and wrong outlet | PASS | — | LiveDiningIntegrationTests |
| D02 | Live Tables | Target floor load, no recurrence of 503 | Authenticated 200 with correct outlet cards | Browser timed out; target schema inaccessible | BLOCKED | High | B01, C02 |
| E01 | Orders | Draft, persistence, idempotency and concurrent create | No duplicate order or orphan rows | Fixture passed order creation and replay/conflict assertions | PASS | — | OrderTransactionIntegrationTests |
| F01 | Catalog | Availability, effective prices and confirmation recheck | Server rejects invalid or changed catalog selections | Repository fixture passed selected catalog and confirmation scenarios | PASS | — | OrderTransactionIntegrationTests |
| G01 | Customization | Variants, modifiers and outlet overrides | Valid pricing and snapshots; invalid selections rejected | Fixture passed with the outlet-pricing test branch enabled in the disposable fixture | PASS | — | OrderTransactionIntegrationTests |
| H01 | Calculations | Quantity, modifier pricing and multi-line subtotal | Server-calculated decimal values match expectations | Fixture asserted ₹2,450 subtotal with quantities 2 and 3 | PASS | — | OrderTransactionIntegrationTests |
| I01 | Lifecycle | Confirm, cancel, stale conflict and rollback | Versioned transitions stay atomic | Fixture passed including confirmation/cancellation race and rollback | PASS | — | OrderTransactionIntegrationTests |
| I02 | Lifecycle | Complete an order through Phase 9 endpoint | Supported completion action exists | Schema accepts completed; no Phase 9 completion route found | NOT IMPLEMENTED | — | OrdersController and order_foundation.sql |
| J01 | Audit | Actor, reason, version, pagination, history, failed-write rollback | Consistent history and scoped access | Fixture passed selected history, ordering and visibility assertions | PASS | — | OrderTransactionIntegrationTests |
| K01 | Session integration | Multiple orders, unique totals, merges/releases and unresolved-order closure guard | No duplicate totals; history remains after close | Repository fixture passed totals, merge/release, close guard and history assertions | PASS | — | OrderTransactionIntegrationTests |
| L01 | Concurrency | Open/transfer races, create vs close, confirm vs cancel, rollback | One winner where versions conflict; no partial writes | Both disposable repository fixtures passed | PASS | — | phase9-local-db.trx |
| M01 | Realtime | Hub/subscription and Angular lifecycle contracts | Automated contract/lifecycle coverage passes | Covered by backend and frontend suites; no network delivery evidence | PASS | — | Local and CI suites |
| M02 | Realtime | Two terminals, delivery, reconnect and revocation | Correct authorized signals reach only matching sessions | No authenticated two-terminal run; flags unchanged | BLOCKED | High | C02 and approval requirement |
| N01 | UI/accessibility | Responsive floor, order workspace, keyboard, conflict and network states | Verified on exact authenticated frontend | Browser verification unavailable during this run | BLOCKED | Medium | Browser timeout |
| O01 | API | Discover methods, routes, scope and flags | Contract map available | 22 operations found across LiveTablesController and OrdersController | PASS | — | Controller source |
| O02 | API | Authenticated endpoint statuses, response bodies and side effects | Matches each controller contract | Repository assertions and anonymous HTTP checks only | BLOCKED | High | C02, M02 |
| P01 | Security | Phase 9 SQL release gate | RLS and no direct anon/authenticated grants on four order tables | DO block passed on disposable schema | PASS | — | supabase/tests/order_security_release_gate.sql |
| P02 | Security | Repository tenant/outlet/actor checks | Foreign scope denied | Fixtures asserted cross-outlet 404 and unauthorized actor/tenant rejection | PASS | — | Both repository fixtures |
| P03 | Security | Target two-tenant APIs, direct role access and revocation | Isolation and least privilege proved in deployment | Target audit and authenticated end-to-end tests blocked | BLOCKED | High | B01, C02, M02 |
| P04 | Security | SQL/HTML rendering and sensitive logging review | Review all entry points and log paths | Comprehensive review pending | NOT RUN | — | No authorized full review evidence |
| Q01 | Backend | Exact-commit solution build | Successful restore and build | Passed with two CS8620 nullability warnings | PASS | — | Local dotnet build |
| Q02 | Backend | Standard test suite | No failures and skips accounted separately | 193 pass, 0 fail, 2 skipped; both skips passed separately in L01 | PASS | — | phase9-qa.trx |
| Q03 | Frontend | Clean locked dependency install and production build | Reproducible dependencies and bundle | Local npm ci and production build passed | PASS | — | Exact-checkout install and build |
| Q04 | Frontend | Chrome Headless suite | No failures | 152 passed locally and 152 passed in CI | PASS | — | GitHub Actions run 47658750780 |
| Q05 | CI | Review exact-commit jobs | Both jobs observed and skips tracked | Backend and frontend succeeded; lockfile repair steps skipped as conditional | PASS | — | GitHub Actions run 47658750780 |
| R01 | Performance | Measure low-volume auth rejection | Record real response timings | Warm rejection sample 5–38 ms; first request 773 ms | PASS | — | curl time_total on loopback |
| R02 | Performance | Authenticated throughput, large orders, repeated navigation and soak | Measure useful latencies and resource growth | No authenticated requests or sustained test executed | NOT RUN | — | No benchmark evidence |
| R03 | Scope | Phase 9 tax/discount settlement, payment and KOT checkout | Dedicated paths identified if implemented | No Phase 9 settlement/payment/KOT route in the order controller | NOT IMPLEMENTED | — | OrdersController |
| R04 | Scope | Production data mutation or flags | Exclude production changes | Excluded by QA authorization | NOT APPLICABLE | — | QA brief |

## 5. Automated tests and CI

- Backend restore/build succeeded locally with two CS8620 warnings in the outlet header parsing call sites. Standard test run had **193 passed, 0 failed, 2 skipped**. A dedicated PostgreSQL run executed both skipped fixtures and recorded **2 passed, 0 failed, 0 skipped**.
- Frontend locked installation and Angular production build passed locally. Exact-commit GitHub Actions ran **152 frontend tests successfully**. The local Chrome Headless run also recorded **152 passed**, with build and test exit codes both 0.
- GitHub’s matching run passed both jobs. The install-repair steps were skipped because the install succeeded. The CI backend also recorded 193 passed and two skipped. No flaky classification is supported by this sample. [Exact-commit Orders validation](https://github.com/jay-555/Profit/actions/runs/47658750780)
- Backend evidence files in the QA checkout are `backend/tests/HospitalityOS.Application.Tests/TestResults/phase9-qa.trx` and `phase9-local-db.trx` in the same directory.

## 6. Mandatory end-to-end workflows

All ten full workflows remain **BLOCKED** as authenticated end-to-end runs. The middle column records the coverage that actually executed below that level.

| ID | Workflow | Executed evidence | Remaining gate |
| --- | --- | --- | --- |
| 1 | Standard dine-in order | Session open, draft, variants/modifiers, totals and confirmation passed at repository level | Owner browser and delivery |
| 2 | Multiple orders | Combined session counts/subtotals asserted | Authenticated workspace |
| 3 | Table transfer | Transfer race, session identity and order association covered | Authenticated floor and workspace |
| 4 | Merged tables | Shared session, release and deduplicated subtotal passed | Authenticated UI |
| 5 | Cancellation | Audit actor/reason, cancellations, totals and closure assertions passed | Browser read-only and retry behavior |
| 6 | Concurrent terminals | Repository races and version conflict assertions passed | Two independent authenticated terminals |
| 7 | Catalog change | Identity/availability/pricing revalidation and retry covered by selected fixture scenarios | Browser catalog edit and conflict recovery |
| 8 | Tenant isolation | Wrong tenant/outlet/actor repository checks and disposable RLS grants passed | Two real synthetic tenant identities across authenticated API and SignalR |
| 9 | Realtime recovery | Automated lifecycle/contracts only | Disconnect/reconnect and actual network delivery |
| 10 | Session closure protection | Unresolved order blocked; cancel, close and preserved history asserted | Authenticated floor/API |

## 7. Security, performance, UI and reliability

- **Security.** Six unauthenticated HTTP/hub calls returned 401. Disposable RLS and direct grant checks passed for all four Phase 9 order tables. Repository scope tests included wrong outlet identifiers and unauthorized actors. Target RLS, real nonowner/admin/inactive users, revoked sessions, hub leakage, and full application security review remain open. No vulnerability is confirmed by the missing target evidence.
- **Transaction integrity.** The PostgreSQL fixture verified selected races and rollback, including persistence of the committed order version, price and matching event. This evidence covers exercised repository scenarios on a fresh isolated schema. Live network failures and production concurrency characteristics remain unmeasured.
- **Performance.** Loopback anonymous response times in route order were 773, 23, 38, 6, 8 and 7 ms, rounded. The first sample included cold-start effects. These are authentication rejection timings. The two disposable fixtures took 38 seconds combined and do not provide business-request latency.
- **UI and accessibility.** The frontend suite covered component/service and realtime lifecycle behavior. The signed-in browser tool timed out before inspection. Responsive screenshots, keyboard flow, screen-reader behavior, real network recovery and visual defects remain unverified.

## 8. Defects, risks and remediation

### P9-QA-001 · High · Duplicate version in baseline migration history

- **Affected area and environment.** Deployment migration pipeline at the tested commit.
- **Precondition and reproduction.** List the basenames in `supabase/migrations` and group by the prefix before the first underscore.
- **Expected.** A unique identifier for each versioned migration, with history reconciled before rollout.
- **Actual and evidence.** `20261205000003_dining_tables.sql` and `20261205000003_menu_management_v1.sql` share version `20261205000003`. Both SQL files executed when ordered by full filename in disposable PostgreSQL. The target ledger was inaccessible.
- **Root cause.** Two baseline migrations were authored with the same version prefix.
- **Fix.** Compare the actual migration ledger and schema or checksums first. Preserve applied history and assign a reviewed unique version only where appropriate. Validate clean install and upgrade from a copy of the existing schema before the rollout.
- **Regression.** Enforce migration-version uniqueness in CI and run the migration tool against both a clean and a representative already-migrated database.

### Release blockers and unverified risks

- **Schema reconciliation.** Phase 9 and V1 use different tables and lifecycle projections. Inspect the live catalog read-only and decide coexistence or migration with explicit ownership, crosswalk, preservation, and rollback. Do not treat the reported V1 tables as Phase 9 substitutes.
- **Runtime gates.** Approve an isolated authenticated environment with two synthetic tenants, two outlets each, two terminals, owner and limited-role accounts, and explicitly approved order/realtime flags. No target flag was enabled.
- **Incomplete features.** The Phase 9 order controller has no completion or checkout/payment settlement endpoint. Tax, discount, payment and KOT settlement integration require separate scope and evidence.
- **Warnings.** Review the backend outlet-header nullability warnings and locked npm dependency deprecation notices separately. No fixes were proposed as already implemented.

## 9. Release gate and regression order

1. Restore authorized read-only access to the named project and record catalog, grants, policies, migration journal and V1 dependencies.
2. Review a data-preserving migration plan and gate it with clean and upgrade rehearsal, RLS/grants checks and the two PostgreSQL fixtures.
3. Verify the exact authenticated UI/API build and run workflows 1–5 and 10, followed by stale-version, catalog-change and isolation workflows 6–8.
4. Run network-level two-terminal delivery and recovery workflow 9 plus revocation/leakage checks. Then record responsive, keyboard and performance evidence.
5. Reassess readiness only after the database, authenticated workflow and isolation gates are supported by execution evidence.

