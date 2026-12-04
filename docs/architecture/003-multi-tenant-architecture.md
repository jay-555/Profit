# Phase 3: Multi-Tenant Architecture

## 1. Tenant Data Model & Isolation
- **`public.tenants`**: Represents each organization/property (`id`, `name`, `slug`, `is_active`).
- **`public.profiles`**: Mirrors `auth.users` via trigger `on_auth_user_created`.
- **`public.tenant_members`**: Many-to-many join between `tenants` and `auth.users` with `role` and `is_active`.
- **Row Level Security (RLS)**:
  - Enabled on `tenants`, `profiles`, and `tenant_members`.
  - Helper functions `public.is_tenant_member(p_tenant_id uuid)` and `public.get_user_tenant_ids()` scope all queries to active memberships for `auth.uid()`.
  - All future domain tables must include `tenant_id uuid NOT NULL REFERENCES public.tenants(id)`, enable RLS, and enforce `public.is_tenant_member(tenant_id)`.

## 2. Backend Tenant Resolution & Authorization
1. `TenantResolutionMiddleware` runs after `UseAuthentication()` and before `UseAuthorization()`.
2. Reads the `X-Tenant-Id` header, validates it is a UUID (`400 Bad Request` otherwise), and verifies active membership in PostgreSQL via `ITenantMembershipService` (`403 Forbidden` if not a member).
3. Populates scoped `ITenantContext` (`TenantId`, `TenantName`, `TenantSlug`, `MembershipRole`).
4. `[Authorize(Policy = PolicyNames.RequireTenant)]` enforces that a valid tenant context was resolved (`TenantMemberHandler`).

## 3. Angular Tenant Context
- Register `tenantInterceptor` after `authInterceptor` in `provideHttpClient(withInterceptors([authInterceptor, tenantInterceptor]))`.
- Use `TenantService.loadUserTenants()` after login to populate available tenants and auto-select/restore `activeTenant`.
- Protect tenant-scoped routes with `[authGuard, tenantGuard]`.
