# Hospitality OS

Multi-tenant hospitality management application built with **Angular**, **ASP.NET Core Web API**, and **Supabase**.

## Repository Structure

- `frontend/` — Production Angular SPA (keeps its own `node_modules/`)
- `demo/` — Standalone Angular demo application (keeps its own `node_modules/`)
- `backend/` — ASP.NET Core Web API (`HospitalityOS.sln`)
- `supabase/` — Supabase SQL migrations and configuration
- `design-sample/` — Static HTML/CSS/JS design prototype
- `docs/` — Architecture and implementation documentation

## Local Development

### Backend (.NET Web API)
```bash
cd backend
dotnet restore
dotnet run --project src/HospitalityOS.Api
```

### Frontend (Production Angular)
```bash
cd frontend
npm install
npm start
```

### Demo (Standalone Angular)
```bash
cd demo
npm install
npm start -- --port 4201
```
