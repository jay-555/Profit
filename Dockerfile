# The app and the API in one image, on port 8080. See docs/hosting.md for the settings.
FROM node:22-slim AS app
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# The public Supabase key. Anyone who opens the app can read it, so it is not a secret.
ARG SUPABASE_ANON_KEY
RUN node scripts/set-supabase-key.mjs && npm run build

FROM mcr.microsoft.com/dotnet/sdk:8.0 AS api
WORKDIR /src
COPY backend/ ./backend/
RUN dotnet publish backend/src/HospitalityOS.Api -c Release -o /out

FROM mcr.microsoft.com/dotnet/aspnet:8.0
WORKDIR /app
COPY --from=api /out ./
COPY --from=app /src/frontend/dist/hospitality-os/browser ./wwwroot
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "HospitalityOS.Api.dll"]
