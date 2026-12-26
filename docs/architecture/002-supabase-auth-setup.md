# Phase 2: Supabase Authentication Setup & Integration Guide

## 1. Supabase Dashboard Configuration
1. Create a project in Supabase (or open your existing project).
2. Go to **Authentication → Providers → Email** and ensure **Email** is enabled.
   - Optionally disable **Confirm email** during local development for faster testing.
3. Go to **Authentication → URL Configuration**:
   - **Site URL**: `http://localhost:4200`
   - **Redirect URLs**: `http://localhost:4200/**`
4. Go to **Project Settings → API** and copy:
   - **Project URL** (`https://<project-ref>.supabase.co`)
   - **anon public** key (for Angular only)
   - If your project uses HS256 JWTs, copy **JWT Secret** from **Project Settings → API → JWT Settings** (for .NET `user-secrets`).

## 2. Backend (.NET) Configuration
In `backend/src/HospitalityOS.Api`:
1. Set `Supabase:Url` in `appsettings.Development.json` to your Project URL.
2. If your Supabase project uses HS256 signing, store the JWT secret using `dotnet user-secrets` (never commit it):
   ```powershell
   dotnet user-secrets init
   dotnet user-secrets set "Supabase:JwtSecret" "<YOUR_SUPABASE_JWT_SECRET>"
   ```
   *(If your project uses asymmetric JWKS signing, leave `Supabase:JwtSecret` unset; `.NET` will use `Authority = <Supabase:Url>/auth/v1` automatically.)*
3. Store the database connection string in user secrets as well. Leave `ConnectionStrings:DefaultConnection` empty in `appsettings.Development.json`.
   ```powershell
   dotnet user-secrets set "ConnectionStrings:DefaultConnection" "<YOUR_SUPABASE_CONNECTION_STRING>"
   ```
4. Restore and run:
   ```powershell
   dotnet restore
   dotnet run
   ```

## 3. Frontend (Angular) Integration
1. Install `@supabase/supabase-js` in `frontend/`:
   ```powershell
   npm install @supabase/supabase-js
   ```
2. Update `frontend/src/environments/environment.development.ts` with your Supabase `url` and `anonKey`.
3. Register the interceptor and initializer in `app.config.ts`:
   ```ts
   import { provideHttpClient, withInterceptors } from '@angular/common/http';
   import { inject, provideAppInitializer } from '@angular/core';
   import { authInterceptor } from './core/auth/auth.interceptor';
   import { AuthService } from './core/auth/auth.service';

   export const appConfig: ApplicationConfig = {
     providers: [
       provideHttpClient(withInterceptors([authInterceptor])),
       provideAppInitializer(() => inject(AuthService).initialize()),
       // ...existing providers
     ]
   };
   ```
4. Protect routes in `app.routes.ts` with `authGuard` and `guestGuard`.
5. Wire your existing login, register, and logout UI components to `AuthService.login()`, `AuthService.register()`, and `AuthService.logout()`.

## 4. Phase 2 Validation Checklist
- `GET /api/health` returns `200 OK` without a token.
- `GET /api/auth/me` returns `401 Unauthorized` without a token.
- Registering / logging in via Angular obtains a Supabase session and persists across page refresh.
- Calling `AuthService.fetchCurrentUserFromApi()` returns `200 OK` with `{ userId, email, role }`.
- Logging out clears the session and redirects to `/login`.
