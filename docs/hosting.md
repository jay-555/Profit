# Hosting

The `Dockerfile` packs the app and the API into one image. The API serves the app, so there is one web address, no list of allowed origins to keep, and no address inside the build. It runs on any host that can run a Docker container all the time.

## Build

```bash
docker build --build-arg SUPABASE_ANON_KEY=<public key> -t hospitality-os .
```

Use the anon or publishable key from Supabase, Project Settings, API keys. Everyone who opens the app can read it. The build stops if the key is missing or is a secret key.

## Settings on the server

| Setting | Value |
|---|---|
| `ConnectionStrings__DefaultConnection` | `Host=…;Port=5432;Database=postgres;Username=postgres.<project>;Password=…;SSL Mode=Require`, with the host and user name of Supabase's Session pooler |
| `Orders__Enabled`, `Kot__Enabled` | `true` |
| `Database__AutoMigrate` | `false` |
| `ASPNETCORE_FORWARDEDHEADERS_ENABLED` | `true`, only when the host or a proxy in front adds `X-Forwarded-For` and the container cannot be reached directly |
| `Billing__…`, `WaiterOpening__FingerprintKey` and others in use | The same values as today. `dotnet user-secrets list` in `backend/src/HospitalityOS.Api` shows them; write each `:` as `__` |

The image leaves out `appsettings.Development.json`, so anything set only there, such as table billing for an outlet, needs its own setting.

Without the forwarded headers setting, the server sees every visitor as the proxy, and all devices share one limit of 30 staff PIN sign-ins a minute.

## Run

- The container listens on port 8080. Put `https` in front of it.
- `/health` answers `ok` when the server is running. It does not check the database, so a database outage does not restart the server.
- Allow WebSockets for `/hubs/` if live updates are switched on.
- After the first release, add the web address in Supabase under Authentication, URL Configuration, so that password reset links open the live app.

## Installed app

Staff can put the app on a phone's home screen. This needs `https`, which the setups here already have.

- On Android, the sign-in screen and the account menu offer **Install app**. On iPhone, use Share, then **Add to Home Screen**, and sign in from the new icon: it does not share sign-in or device pairing with Safari.
- The phone keeps the app's own files so it can open without a signal. Nothing from the API is kept. A release reaches an open app as a **Reload** prompt.
- The name is in `frontend/public/manifest.webmanifest` and `frontend/src/index.html`. To change the icon, replace the four files in `frontend/public/icons/` and keep their names and sizes. The maskable one needs its mark inside the middle 60%. Android may take a day or more to redraw an installed icon.
- To switch the service worker off on every device, publish `safety-worker.js` in place of `app-sw.js` for one release.

## On a VPS

`deploy/` holds everything for a single server: `compose.yml` runs the app behind Caddy, which gets and renews the `https` certificate, and `release.sh` builds and releases. The server needs Docker with the Compose plugin, git, and ports 80 and 443 free. 4 GB of memory is the size to plan for, because the build runs on the server too.

1. Point the domain's A record at the server.
2. Clone the repository and copy `deploy/.env.example` to `deploy/.env`. Fill it in, then run `chmod 600 deploy/.env`.
3. Run `deploy/release.sh`.

| Command | What it does |
|---|---|
| `deploy/release.sh` | Pulls the current branch, builds and releases it. Goes back by itself if the new release does not start |
| `deploy/release.sh back` | Goes back to the release before. It does not undo database changes |
| `docker compose -f deploy/compose.yml logs -f app` | Shows the server's log |
| `docker compose -f deploy/compose.yml up -d` | Applies a changed `deploy/.env` |

A release restarts the app, so expect a short break. Release outside service hours.

If the server already runs another web server on ports 80 and 443, leave Caddy out and have that web server pass the domain to the app instead.

## Local development

Nothing changes. Without a built app in `wwwroot`, the API serves only the API.
