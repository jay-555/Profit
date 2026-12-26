# ADR 001: Monorepo & Phase 1 Communication Architecture

## Context
Hospitality OS is a multi-tenant web application using Angular (frontend), ASP.NET Core Web API (backend), and Supabase (Auth & PostgreSQL).

## Decisions
1. **Monorepo**: Single Git repository with `frontend/`, `backend/`, `supabase/`, and `docs/` at the root.
2. **REST + JSON**: Frontend communicates with the .NET Web API over HTTP/HTTPS using `camelCase` JSON and RFC 7807 `ProblemDetails` for errors.
3. **CORS**: .NET explicitly allows configured frontend origins (e.g., `http://localhost:4200` in development) with `Authorization` and `Content-Type` headers.
4. **Stateless Auth (Phase 2+)**: Angular authenticates directly with Supabase Auth (`@supabase/supabase-js`) and attaches `Authorization: Bearer <access_token>` to `.NET` API calls.
