# Phase 6: Testing & Security Validation Checklist

## 1. Automated Backend Unit Tests
Run from `backend/`:
```powershell
dotnet test
```
Verifies:
- `RolePermissionsTests`: permission boundaries for `owner`, `admin`, `staff`, `viewer`, and unknown roles.
- `TenantMembershipServiceTests`: invalid roles (`400`), admin blocked from assigning `owner` (`403`), unregistered user (`404`), duplicate member (`409`), and last-owner protection (`400`).

## 2. API Security Smoke Tests
With the API running (`dotnet run --project src/HospitalityOS.Api`):
```powershell
.\scripts\verify-api-security.ps1
```
To test authenticated & cross-tenant isolation checks, copy your Supabase `access_token` from browser DevTools (`localStorage`) and pass:
```powershell
.\scripts\verify-api-security.ps1 -AccessToken "<JWT>" -ValidTenantId "<TENANT_UUID>"
```

## 3. End-to-End Flow Validation
1. **Registration & Login**:
   - Register a new user at `http://localhost:4200/register` and verify a `public.profiles` row is created automatically in Supabase.
   - Sign in at `http://localhost:4200/login`, refresh the browser, and confirm the session persists.
2. **Tenant Isolation & RLS**:
   - Seed a test tenant and `owner` membership in Supabase SQL Editor:
     ```sql
     INSERT INTO public.tenants (name, slug)
     VALUES ('Demo Hotel', 'demo-hotel')
     RETURNING id;

     INSERT INTO public.tenant_members (tenant_id, user_id, role)
     VALUES ('<TENANT_ID>', '<USER_ID>', 'owner');
     ```
   - Verify `GET /api/tenants/current` returns `200` for `<TENANT_ID>` and `403` for any other tenant UUID.
3. **RBAC & Route Protection**:
   - Sign in as a `staff` or `viewer` user and confirm navigating to `/members` redirects to `/unauthorized`.
   - Sign in as `owner` or `admin` and confirm `/members` loads and member management works.
4. **Logout**:
   - Click **Sign Out** and verify `localStorage` session is cleared and protected routes redirect to `/login`.
