# Phase 4: Authorization & Role Management (RBAC)

## 1. Roles & Permission Matrix
| Role | Capabilities |
| :--- | :--- |
| `owner` | Full tenant control (`tenant:manage`, `members:manage`, all operational & reporting permissions) |
| `admin` | Manage members (excluding `owner` role), properties, bookings, guests, and reports |
| `staff` | Read properties; read/manage bookings and guests |
| `viewer` | Read-only access to properties, bookings, guests, and reports |

## 2. Backend Policy Enforcement (.NET)
- `AuthenticationExtensions` registers `PermissionHandler` and a policy for every entry in `Permissions.All`.
- Controllers use `[RequirePermission(Permissions.MembersManage)]` (or `[Authorize(Policy = Permissions.MembersRead)]`), which verifies both an active `ITenantContext` and that the user's `MembershipRole` grants the required permission.
- `TenantMembersController` (`/api/tenants/current/members`) enforces:
  - Only `owner` can assign, modify, or remove another `owner`.
  - The last active `owner` cannot be demoted, deactivated, or removed.

## 3. Supabase RLS
- `20261203000002_rbac_and_member_management.sql` constrains `tenant_members.role` to `('owner', 'admin', 'staff', 'viewer')` and adds `public.has_tenant_role(p_tenant_id, p_roles)` with `INSERT`/`UPDATE`/`DELETE` policies for `owner` and `admin`.

## 4. Angular Route & UI Protection
- Protect routes with `canActivate: [authGuard, tenantGuard, permissionGuard('members:read')]`.
- Use `PermissionService.hasPermission(...)` in templates/components to conditionally show actions.
