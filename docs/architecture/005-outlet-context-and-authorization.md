# 005 — Phase 6A: Outlet context and authorization audit

Status: proposed architecture; documentation only.
Baseline: edb25268775184038c3ac0b9fe6c1f66f814efe5.

## Verified source findings
- TenantResolutionMiddleware validates X-Tenant-Id against active membership before setting ITenantContext. PermissionHandler uses Domain.Authorization.RolePermissions. Preserve both.
- Domain RolePermissions maps owner/admin/staff/viewer. Owner has all permissions; admin has menu and member management but not tenant management. Do not silently expand permissions.
- TenantMembersController already supports list/add by email/update/remove with member permissions. Extend rather than duplicate.
- OutletsController lists with MenuRead and creates/updates with MenuManage. Owner-only Setup UI does not imply owner-only API; reconcile explicitly in 6E.
- TenantService restores tenant selection from localStorage against returned memberships; tenant.interceptor attaches X-Tenant-Id to API requests.
- DiningSetupRepository.FindOutletIdAsync and RestaurantSetupRepository.FindPrimaryOutletIdAsync select first active outlet ordered by created_at,id. RestaurantSetupRepository also creates initial outlet when absent. Preserve onboarding while removing implicit selection for operational requests.
- 20261205000002_outlets.sql and 20261205000003_dining_tables.sql define outlet-scoped data and tenant-membership SELECT RLS. Dining tables have independent outlet_id and area_id foreign keys; evaluate composite FK to prevent mismatched outlet/area at database level. No live database verification performed.
- Payment/receipt preferences were introduced at tenant level; GST, invoice prefix, hours and closures are outlet fields. Billing preview must use the correct outlet configuration before checkout. Decide preference scope explicitly, do not migrate silently.

## Proposed scope contract
Tenant identity and catalog remain tenant-wide; outlet address, tax, hours, closures, dining and operational transactions are outlet-scoped. Menu catalog remains shared with existing outlet overrides. Payment and receipt preferences remain tenant defaults until an explicit override decision. Invoice issuance is out of scope.
Use a request-scoped IOutletContext resolved after tenant membership. Proposed X-Outlet-Id is untrusted input: parse one UUID, verify active outlet belongs to active tenant and caller has access, then populate context. Never authorize based on frontend storage. Missing required context: 400; malformed: 400; inaccessible/foreign/inactive: uniform 403; unauthenticated: 401. Tenant-wide endpoints must not require outlet context. No implicit first-outlet fallback on migrated operational endpoints. Preserve existing endpoint contracts until coordinated migration.
6B initially owner-only selection, with existing non-owner behavior unchanged until access assignments and endpoint migration are coordinated. Do not advertise outlet isolation before enforcement is complete. Prefer a dedicated authorized outlet discovery endpoint or explicitly adapt existing endpoint after reviewing its consumers.
Frontend selection keyed by user and tenant; validate against fresh authorized outlet list, clear on logout/tenant switch, auto-select only if exactly one accessible active outlet, require choice for multiple, show no-outlet state. Do not attach outlet header to third-party URLs. Scope request/cache keys by tenant and outlet, cancel or discard stale responses on switch, prevent unsaved changes loss. Existing Desk UI only.

## Delivery sequence
- 6B: request context, authorized discovery and owner selector, middleware tests; no change to existing dining semantics yet. Label selector as not controlling legacy modules until migrated, or keep it behind a feature flag.
- 6C: explicitly scope dining and outlet-specific setup/billing reads and writes; separate tenant identity from outlet edits; preserve first-outlet onboarding; review menu overrides, database constraints and RLS. Coordinate rollout with 6D before claiming restricted staff isolation.
- 6D: extend existing membership APIs with outlet assignments; proposed join table tenant/member/outlet with composite ownership constraints and unique assignment. Existing owners retain tenant-wide access. Backfill existing non-owner access deliberately to avoid accidental lockout or privilege expansion; review before migration.
- 6E: approve business role matrix (manager/cashier/waiter/kitchen) and migration mapping; separate outlet management from menu management if approved. Server-side permissions authoritative; frontend guards mirror them.
- 6F: integration and browser regression, direct Supabase access/RLS review (including actual grants and connection role), concurrency and revocation tests.

## Required scenarios
Missing/malformed/duplicate header; unauthenticated; inactive membership; foreign tenant outlet; inactive outlet; unassigned member; owner access; one/multiple/no outlets; tenant switch and logout; stale responses; cross-outlet table/area IDs; unchanged tenant-wide APIs; first outlet onboarding; direct database access; permission revocation; outlet-specific GST and invoice preview; existing single-outlet regression. Add backend and frontend scenario tests with each behavioral PR.
No new roles, runtime code, migration, deployment or production data changes in 6A. No builds or runtime tests executed for this documentation-only audit. Live database grants, full menu repository query audit and final role mapping remain open review items.
