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
| `StaffPins__Secret` | A long random text made once with `openssl rand -hex 32`. See Staff PIN secret, further down |
| `ASPNETCORE_FORWARDEDHEADERS_ENABLED` | `true`, only when the host or a proxy in front adds `X-Forwarded-For` and the container cannot be reached directly |
| `Billing__…`, `WaiterOpening__FingerprintKey` and others in use | The same values as today. `dotnet user-secrets list` in `backend/src/HospitalityOS.Api` shows them; write each `:` as `__` |

Limited database login, further down, has a safer user name for the connection.

The image leaves out `appsettings.Development.json`, so anything set only there, such as table billing for an outlet, needs its own setting.

Without the forwarded headers setting, the server sees every visitor as the proxy, and all devices share one limit of 30 staff PIN sign-ins a minute.

## Staff PIN secret

Staff PINs are never stored, only a hash (Argon2id). A PIN is so short that anyone with a copy of the database could still find it by trying them all, so each PIN is first mixed with a secret that only the server has.

1. Run `openssl rand -hex 32` and put the result in `StaffPins__Secret`, before the first release that has this setting.
2. Keep a copy somewhere off the server, such as a password manager, and not beside the database backups.

- **Don't change or lose it.** PINs stored with it can't be checked without it: PIN sign-in then says it is unavailable, and works again once the original is back. If it is gone for good, set a new one and reset every staff PIN from Team.
- Without the setting, sign-in works and the server's log has a warning at each start. PINs stored meanwhile move to the secret at each person's next sign-in, as do PINs from before Argon2id. Approvals with a manager's PIN don't move it; their next sign-in does.
- Every server that uses the same database needs the same secret, a developer's computer included.
- Going back to a release from before this setting leaves anyone who has signed in since unable to use their PIN until it is reset or the newer release is back.

## Limited database login

The app can connect as `hospitalityos_app` in place of `postgres`. That login reads and writes the app's data but owns no table, so someone who gets hold of the server cannot take the locks off the activity log or change the database's structure. Move to it once everything else works:

1. Run `scripts/app-login-check.sql`, the migration `20261231000005_limited_app_login.sql`, `scripts/app-login-verify.sql` and `scripts/app-login-enable.sql` in the Supabase SQL editor. The last one shows the password once.
2. In `ConnectionStrings__DefaultConnection`, change `Username=postgres.<project>` to `Username=hospitalityos_app.<project>` and put in the new password. Keep the old line somewhere safe. Restart the app outside service hours.
3. Sign in, take an order, bill it and settle it.

To go back, put the old line back and restart. Nothing else depends on it.

- Run database updates as `postgres`, in the SQL editor as usual. `Database__AutoMigrate` does not work with this login.
- Tables added later work by themselves. `scripts/app-login-verify.sql` checks that.
- Keep the `postgres` password off the server after the change.

## Copy of the activity log's seals

The app seals new activity log entries each minute, and **Check log** finds any entry altered since. Someone with the database password could still alter entries and then redo every seal. A daily copy in a place nobody can alter shows that too. It holds only ids and fingerprints, nothing about people or sales, and is off until a bucket is set.

1. In Amazon S3, create a private bucket in Mumbai (`ap-south-1`) with **Object Lock** on. It can only be switched on together with versioning. Set no default retention; the app sets it on each file.
2. Create an IAM user for the app with only this policy, and an access key for it:

   ```json
   {"Version": "2012-10-17", "Statement": [
     {"Effect": "Allow", "Action": "s3:ListBucketVersions", "Resource": "arn:aws:s3:::BUCKET"},
     {"Effect": "Allow", "Action": ["s3:PutObject", "s3:PutObjectRetention", "s3:GetObjectVersion"], "Resource": "arn:aws:s3:::BUCKET/seals/*"}
   ]}
   ```

3. Add the settings and restart the app:

| Setting | Value |
|---|---|
| `AuditLog__SealCopies__Bucket` | The bucket's name |
| `AuditLog__SealCopies__AccessKeyId`, `AuditLog__SealCopies__SecretAccessKey` | The IAM user's access key |
| `AuditLog__SealCopies__Region` | `ap-south-1` unless the bucket is elsewhere |
| `AuditLog__SealCopies__KeepYears` | `8` unless you want another number. **No one can delete a file before then**, Amazon and the account's owner included, short of closing the account. Use `1` while trying it out |

The first copy is made within two minutes, then one each day. **Check log** says up to which day the seals match the copies. If it says no copy has been made yet, look for "could not be copied" in the server's log.

Use an Amazon account that the people with the database password cannot sign in to. Otherwise one person controls both.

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
