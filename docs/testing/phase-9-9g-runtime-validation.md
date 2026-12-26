# Phase 9.9g — runtime validation

Status: blocked pending lockfile regeneration and execution evidence. The workflow intentionally uses npm ci, not npm install, so dependency drift fails visibly.

From frontend with Node 22 and npm 10, run `npm install --package-lock-only --ignore-scripts`, review the lockfile diff (including SignalR 8.0.7 and transitive dependencies), commit it to this branch, then run `npm ci`, `npm run build`, `npm test`. From backend with .NET 8 run `dotnet restore HospitalityOS.sln`, `dotnet build HospitalityOS.sln --no-restore`, `dotnet test HospitalityOS.sln --no-build`.

Ordinary CI does not establish disposable database integration coverage. Apply candidate SQL in documented dependency order only to a disposable database, execute the opt-in order transaction fixture and security SQL gates, and record actual two-tenant HTTP/SignalR, browser conflict and accessibility evidence per preceding phase documents. Never use production credentials. Keep order flags disabled until all gates pass. No consolidation until explicit approval.

Local environment has Node 22/npm 10 but no network access to GitHub or .NET SDK. No lockfile was fabricated, no builds/tests executed, no schema applied.
