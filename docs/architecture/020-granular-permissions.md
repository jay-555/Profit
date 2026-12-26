# Phase 6E.1 — granular restaurant authorization

## Compatibility
Keep owner/admin/staff/viewer and existing permission checks unchanged until migration and enforcement review. No automatic role remapping. New roles are proposals, not assignable yet. Existing tenant-wide menu and reports semantics remain unchanged. Do not register proposed permission identifiers in Permissions.All until enforcement exists.

## Proposed permission catalog
Tenant scope: tenant:read, tenant:manage, members:read, members:manage, members:assign_outlets, members:activate, roles:read, roles:manage, menu:read, menu:manage.
Outlet scope: tables:read, tables:manage, orders:read, orders:create, orders:update, orders:cancel, kot:read, kot:create, kot:update_status, billing:read, billing:checkout, payments:collect, payments:refund, discounts:apply, inventory:read, inventory:manage, reports:outlet_read.
Tenant-wide financial reporting: reports:financial_read. Existing reports:read remains legacy until reviewed.

## Proposed least privilege templates
Owner: all implemented permissions, all active outlets; protected role.
Manager: tenant/menu read; assigned outlet tables read/manage, orders read/create/update/cancel, KOT read/create/update status, billing read/checkout, payments collect, discounts apply, inventory read/manage, outlet reports read. No refund, tenant setup, role or member administration by default.
Cashier: tenant/menu read; assigned outlet tables read, orders read, billing read/checkout, payments collect. No refunds or discounts by default.
Waiter: tenant/menu read; assigned outlet tables read, orders read/create/update, KOT read/create. No checkout, refunds, cancellation or discounts.
Kitchen staff: tenant/menu read; assigned outlet KOT read/update status. No customer or financial access.
Accountant: tenant read; assigned outlet billing read and outlet reports read. Tenant-wide financial reports require separate explicit grant; no payment mutation.
Viewer: retain legacy role unchanged until explicit migration; future outlet viewer read-only scope to be defined separately.

## Enforcement
Authenticate JWT, resolve active tenant membership, check endpoint permission, validate active outlet assignment for outlet-scoped operations, constrain repository query by tenant/outlet. Unknown role/permission denies. No client-provided role claims trusted. Tenant permissions never imply outlet permissions. Owner bypass applies only to outlet assignment, not inactive membership or outlet. No generic global header until endpoint scope audited. Frontend visibility is convenience, not authorization.
Future custom roles deferred until protected built-ins, grant escalation prevention, audit history and revocation semantics are verified. One role per membership initially; assignments are not per-outlet roles.

## Release gates
Pending assignment and dining integrity migrations; existing direct Data API RLS and grants, last-owner concurrency, stale membership mutation and operational middleware review. Add tests for each permission, cross-tenant/outlet, missing/unknown role, revoked assignment, inactive membership, legacy role regression and direct Data API. Do not enable future roles until schema constraints, backend and frontend agree. No builds/tests or migrations performed in this documentation phase.

## Next
6E.2 permission catalog and enforcement tests without expanding access; 6E.3 role schema and explicit integration; 6E.4 management UI; 6E.5 navigation and guards; 6E.6 security regression.
