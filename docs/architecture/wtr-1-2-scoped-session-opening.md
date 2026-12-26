# WTR-1.2 — Scoped session opening (inactive)

Adds POST /api/tenants/current/live-tables/{id}/open-scoped with a named authenticated policy requiring tables:read, dining:open_session and dining:customer_attach. The existing /open route and all legacy management routes retain their authorization. Separate endpoint chosen to avoid weakening the legacy policy or changing existing clients.

The reserved keys are not in Permissions.All, so the named policy denies all callers, including dormant stored grants. The repository also denies direct scoped calls before database access while either key is inactive. Shared repository authorization checks the active catalog before querying effective grants. No new role grants, SQL or frontend actions.

Once activated in a separately reviewed migration, scoped opening will reuse the existing transactional open implementation, requiring both scoped grants and tables:read, a valid customer phone and guest count, active membership and assigned outlet. Existing shared tenant lock precedes permission checks, outlet advisory lock and table/version/capacity checks. Failed customer linkage aborts the transaction; notifications only follow success. No scoped close, ready, merge, transfer, release, standalone customer lookup or relink.

Tests cover reserved endpoint denial (including owner, manager, waiter and cashier supplied dormant grants), anonymous denial and existing route metadata. Positive scoped lifecycle, concurrent opening, revoked assignment and cross-scope database-backed acceptance remain gated until a safe activation package is available. No hosted migration.
