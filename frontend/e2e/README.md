# Phase 9.13 browser regression gate

From frontend, run:

```sh
npm ci
npm install --prefix e2e --no-save --package-lock=false @playwright/test@1.56.1
./e2e/node_modules/.bin/playwright install chromium
./e2e/node_modules/.bin/playwright test --config=e2e/playwright.config.cjs
node e2e/verify-results.cjs test-results/phase9-browser.json
```

CI uses Ubuntu 24.04, Node 22, Chromium, one worker, zero retries, and forbids focused tests. The JSON gate requires each of the 14 named baseline scenarios to pass exactly once and rejects skipped, failed, flaky or missing results; additional passing scenarios are allowed. Update the baseline deliberately when renaming or retiring tests. HTML, JSON, failure screenshots and traces are retained as artifacts.

Coverage: anonymous auth (2), authenticated tenant/outlet and role context (3), dining lifecycle/group operations (2), draft items (1), customization (1), confirmation/cancellation/audit (2), recovery/navigation (3).

The Angular server is loopback-only. HTTP fixtures intercept browser API calls, reject unexpected mutations and block external HTTP requests; service workers are disabled. Synthetic auth and in-memory API state are not real Supabase authentication or backend persistence. WebSocket traffic is not independently fenced by these HTTP routes. Do not use real credentials or hosted API configuration. The isolated runner's transitive dependencies are not independently locked.

Release remains blocked on actual authenticated browser-to-backend/database orchestration, real SignalR and multi-terminal concurrency, security/tenant isolation, hosted migration provenance and upgrade rehearsal, and explicit rollout approval. Keep hosted flags unchanged. Next: Phase 9.14 realtime/concurrency.
