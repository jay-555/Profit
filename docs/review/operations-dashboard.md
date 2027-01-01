# Operations dashboard review

[Desktop preview](dashboard-desktop.png) · [Mobile preview](dashboard-mobile.png)

These screenshots use sample data for a staff member with reporting access. They show the Angular component in isolation. The owner readiness panel and app shell are outside this preview.

## Access decisions

- Tenant routes retain tenant grants regardless of outlet header. Outlet routes resolve staff membership and active assignment before checking permission policies. If outlet role data is unavailable, staff requests fail closed. Owners still need active outlets for single-outlet operations.
- The summary requires tenant:read, reports:read and billing:read. Only owners may omit the outlet. Existing manager and accountant templates do not grant reports:read. No template or existing grant has been changed. Confirm who should receive the combined financial and operational report before rollout.
- Creating an inventory master with an outlet balance requires inventory:manage at both scopes.
- Dashboard totals use the current IST calendar day. Issued totals include outstanding amounts. Recorded payments do not imply bank settlement. A configurable business-day cutoff remains future work.
- Missing operational tables now fail the report instead of appearing as zero activity. Review the [read-only preflight](../../supabase/audit/operations_dashboard_preflight.sql) before testing against a database. It checks object visibility only, not types, policies, function behavior or data integrity. It has not been run.
- Automatic migration defaults to off. Verify deployment overrides before starting any environment.

## Review scenarios

1. Switch from a reporting outlet to a cashier-only outlet during refresh. No previous outlet totals should remain visible.
2. Change tenant during a request, then clear selection. Staff must never receive consolidated data.
3. Compare billed totals with a partially paid bill. Payments should show only amounts recorded today.
4. With an authorized test environment later, verify inactive assignments, cross-tenant IDs, stale grants, database schema readiness and payment reconciliation.

The production roadmap remains open for the other screens, live database integration, complete permission coverage, shift closing, backups and release rehearsal.
