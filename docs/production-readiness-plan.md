# Hospitality OS production plan

14 December 2026 · Working-tree review · Proposed decisions for engineering and operations

## Release decision

Hold general availability. Target a supervised dine-in pilot first. Prove that two unrelated restaurants can trade simultaneously, one with two outlets, without mixing staff rights, orders, cash, inventory or live updates. Each outlet must close its own business day and recover from an interrupted payment.

Assumptions to validate in week one are an India-first pilot, reliable internet with a documented manual fallback, manual recording of cash and externally confirmed digital payments, and staff-assisted onboarding. If autonomous offline sales or integrated collection is contractual, move that work before the pilot and re-estimate. Confirm printer models, supported devices, expected peak orders, close-of-day rules and the person accountable for financial corrections.

## Evidence and priorities

This review includes uncommitted work. Existing roadmap labels describe implementation progress. Use the gates below to determine release status. No hosted database state, production configuration or live traffic was verified.

|Priority|Repository evidence|Decision and proof required|
|---|---|---|
|P0|[Rehearsal manifest](../supabase/pending/phase-9-manifest.json) and [billing SQL](../supabase/pending/billing_foundation.sql). Staff assignments appear in both [versioned SQL](../supabase/migrations/20261207063200_tenant_role_permissions.sql) and [pending SQL](../supabase/pending/staff_outlet_assignments.sql).|Compare actual schemas, grants and migration history. Adopt equivalent objects once, reconcile differences with forward migrations. Never replay the entire pending folder blindly.|
|P0|[Tenant middleware](../backend/src/HospitalityOS.Api/Middleware/TenantResolutionMiddleware.cs) can replace tenant permissions when an outlet header is present. [Program](../backend/src/HospitalityOS.Api/Program.cs) authorizes before [outlet resolution](../backend/src/HospitalityOS.Api/Middleware/OutletResolutionMiddleware.cs), which only runs for marked endpoints.|Separate tenant and outlet grants. Prove an outlet role cannot change tenant administration rights. This is a design risk, not a demonstrated breach.|
|P0|[Dashboard controller](../backend/src/HospitalityOS.Api/Controllers/DashboardSummaryController.cs) uses TenantRead and can aggregate assignments. [Queries](../backend/src/HospitalityOS.Infrastructure/Persistence/DashboardSummaryRepository.cs) include financial metrics, use Asia/Kolkata calendar dates and catch missing-table errors.|Authorize each metric per outlet. Show unavailable data explicitly. Block deployment on missing required tables. Separate issued sales, collected payments and outstanding balances.|
|P0|[Settlement](../backend/src/HospitalityOS.Infrastructure/Persistence/BillingRepository.Settlement.cs) connects order completion with inventory consumption. [Payment recording](../backend/src/HospitalityOS.Infrastructure/Persistence/BillingRepository.Payments.cs) supports partial payments.|Test payment and completion independently under concurrent retries. Provide a recovery queue for paid orders awaiting completion and structured stock shortfalls.|
|P1|[Role and tax migration](../supabase/migrations/20261211000001_outlet_scoped_roles_and_tax_policies.sql) supports nullable role overrides. [Roadmap](../IMPROVEMENT_ROADMAP.md) describes legacy policy fallback.|Review inherited grants before cutover. Require approved outlet billing settings and preserve the exact policy on issued bills.|

## Architecture and ownership

Keep the Angular SPA, ASP.NET Core modular monolith, Supabase Auth, PostgreSQL and SignalR. Deploy the SPA and API independently with compatible API contracts. Add a worker for durable jobs when needed. Keep a single database transaction for tightly coupled restaurant writes. Use a transactional outbox for notifications, printing jobs and external integrations that need retries. Make consumers deduplicate by event ID. Split a service only after measuring an independent scaling or availability need.

|Boundary|Owns|Rules|
|---|---|---|
|Platform|Plans, tenant provisioning, support, service health|Separate platform policies. Support access requires an approved reason, expiry and audit trail.|
|Tenant|Brand, memberships, custom roles, shared catalog, base recipes, plan|One identity may join multiple tenants. Each membership has its own status. Protect the last owner during concurrent changes.|
|Outlet|Floor, tables, stations, shifts, orders, KOT, bills, tenders, stock ledger, printer routes|Require an active outlet even for owners performing operational writes. Table 1 can exist in both branches.|
|Shared with local overrides|Menu availability, price, variants, modifiers, recipe versions, receipt preferences|Resolve outlet override then tenant default for allowed fields. Show inheritance in setup. Snapshot prices and recipe version when confirmed.|
|Financial configuration|Seller details, tax policies, invoice series, currency, business-day cutoff|Assign explicitly per outlet. Validate with the restaurant's accountant before activation. Keep issued documents reproducible after settings change.|
|Customers|Guest contact and visit history|Default to outlet visibility. Enable brand-wide profiles only after deciding purpose, access, retention and consent handling.|

Use shared tables with tenant and outlet keys for the initial product. Enforce parent relationships with composite foreign keys or equivalent constraints. Scope uniqueness to the business rule, including invoice series and idempotency keys. Index actual query patterns such as tenant, outlet, status and created time. Validate with query plans at realistic volume. Cross-outlet stock transfers need permission at both ends, paired ledger entries and a transfer ID. Never change the outlet of an existing sale.

## Access contract

1. Authenticate, resolve active tenant membership, classify the endpoint as platform, tenant, single outlet or aggregate. Make missing classifications fail CI. Exempt only reviewed public routes.
2. Tenant routes use tenant grants regardless of outlet selection. Single-outlet routes validate the selected outlet, tenant relationship, assignment and role before authorizing the action. Preserve explicit owner-only restrictions during migration. Do not simply reorder middleware without checking its dependencies.
3. Prefer explicit outlet roles. During migration allow inheritance only for an existing active assignment with an approved default. Apply explicit denies last. A missing assignment grants no operational access to staff. Revalidate sensitive writes inside their transaction.
4. Aggregate routes compute the permitted outlet set per metric on the server. Never union roles across outlets. Return no data for an empty set. Make all-outlets mode read-only.
5. Apply the same rules to exports, scheduled jobs, cached responses and live subscriptions. On scope switch cancel requests, clear local stores, leave previous groups, and reject stale responses. Revoke live access on reassignment and recheck on reconnect.
6. Inventory all browser-accessible Supabase tables, views, functions and storage. Restrict direct access, verify grants and row policies with actual application identities. Keep privileged credentials server-side. Test API database access separately. Require stronger authentication for privileged accounts and record access changes.

### Suggested starting roles

|Role|Default reach|Allowed work|Excluded by default|
|---|---|---|---|
|Owner|Entire tenant|Manage staff, outlets, configuration and consolidated reports|Platform administration|
|Area manager|Selected outlets|Compare authorized outlets, supervise shifts|Tenant ownership and subscription changes|
|Outlet manager|Assigned outlet|Floor, shifts, local availability, approved corrections|Other outlets, tax configuration|
|Cashier|Assigned outlet|Issue bills, record payments, reprint receipts, close drawer|Role changes, self-approved refunds|
|Waiter|Assigned floor or outlet|Sessions, orders, kitchen submission|Tender totals, stock cost|
|Kitchen|Assigned outlet and station|View relevant tickets and update preparation|Customer contact, payments|
|Stock controller|Assigned outlet|Receive, count, adjust with reason|Checkout and staff grants|
|Accountant|Explicit reporting scope|Reconcile and export financial records|Operational writes|

Treat these as templates backed by action permissions. Example acceptance test — Priya manages A, serves as cashier in B and has no assignment in C. She can approve a permitted adjustment in A, collect in B, and cannot approve in B. A consolidated manager report includes A alone. Removing B during a shift stops B reads, writes and live updates while A remains available.

## Delivery backlog

Indicative elapsed weeks assume two backend engineers, one frontend engineer, one QA engineer and part-time operations and product support. Workstreams overlap. Re-estimate after the first schema rehearsal. Gates determine release dates.

|Window and lead|Deliverables|Exit evidence|
|---|---|---|
|Week 1 — tech lead and product|Capture a reviewed commit, map routes to permissions, inventory feature flags and external services, agree pilot scope. Run existing backend, Angular, browser and DB workflows against the same revision.|Baseline results, named owners, prioritized defects and signed role matrix.|
|Weeks 1–2 — database lead|Reconcile pending and deployed SQL, include role and tax changes, check orphan rows and duplicate keys. Use additive changes, batched backfills, constraint validation and delayed removal. Separate migration credentials from runtime.|Fresh install and upgrade from a sanitized prior snapshot yield equivalent schemas. Restore a backup and reconcile counts, balances and permissions.|
|Weeks 2–4 — API and frontend|Implement access contract, assignment editor, clear tenant and outlet indicator, permission-aware navigation, report filters and revocation. Audit every setup route and realtime group.|Automated mixed-role matrix passes across API, UI, DB and SignalR. No unauthorized financial metrics.|
|Weeks 3–6 — POS and QA|Complete the service-day workflow below. Test real receipt and kitchen printers, mobile waiter layout, desktop checkout, keyboard entry, interrupted saves, multiple tabs and reconnects.|Restaurant staff run two rehearsed shifts including exceptions. Reprints are marked, every ticket accounted for, no duplicate collection.|
|Weeks 4–7 — finance and inventory|Add missing shift, refund, void, reconciliation, stock exception and report controls. Validate rounding and historical receipts with approved examples.|Close report matches ledger per outlet and tender. Stock movements reproduce balances. No unexplained differences.|
|Weeks 5–8 — platform and operations|Implement tenant provisioning, invitations, readiness checklist, plan limits, manual entitlements, audit search, data export, retention, monitoring, backups and release pipeline.|Provision second tenant without SQL. Rehearse suspension, reactivation, restore, rollback and incident response.|
|Weeks 8–10 — pilot lead|Release one outlet behind flags, add its second outlet, then an independent tenant. Provide support during peak service and daily reconciliation.|At least seven consecutive reconciled business days across pilot sites including a peak period. No unresolved critical or high-impact defects.|
|Weeks 10–14+ — product and platform|Expand in cohorts. Add automated subscription billing for self-service, renewals, failed-payment handling, cancellation and support tooling. Repeat capacity tests before expansion.|Entitlements follow lifecycle changes, owners can export records, release gates remain green across cohorts.|

### Service-day acceptance script

1. Owner creates restaurant, outlets and staff, configures tables, stations, menu overrides, inventory units, approved billing policy and devices. Block trading until mandatory settings pass. Send and accept an expiring invitation.
2. Cashier opens a shift with a counted float. Waiter opens a table, adds variants and modifiers, sends a kitchen order ticket and adds a second round. Kitchen sees only the correct station and acknowledges each round once.
3. Transfer and merge tables, cancel a prepared item with reason, record waste and require approval for exceptional discounts. Resolve concurrent edits with an explicit refresh and retry. Distinguish cancellation before preparation from waste after preparation.
4. Issue a numbered bill with immutable line, discount, seller and tax snapshots. Collect part cash and part externally confirmed digital tender. Retry after a lost response using the same operation key. Reject overpayment. Payment recording alone does not verify bank settlement.
5. Complete the paid order once, release the table and post consumption once. Surface shortages even at zero stock. Reprint from the saved receipt. Test a failed printer and an application restart between payment and completion.
6. Record an authorized partial reversal linked to the original transaction, preserve original amounts and log actor, approver and reason. Decide separately whether goods actually returned to stock. Reconcile cash and external payment references.
7. Close after midnight using the outlet business date. Expected cash equals float plus cash received and paid-ins less cash refunds and payouts. Require reasons for variance. Show open bills, outstanding amounts and pending corrections. Lock closed shifts and audit subsequent adjustments.

## SaaS and production operations

- Keep restaurant collections separate from SaaS subscriptions. Start with manually administered plans if commercially acceptable. Enforce outlet, user and feature limits server-side, including concurrent creates. Define trial, active, grace, restricted and cancelled states. Avoid interrupting an active service mid-shift. Preserve settlement and owner export access under an agreed policy.
- If integrated payments are required, add merchant onboarding, per-merchant credentials, provider references, verified callbacks, duplicate and out-of-order event handling, reconciliation and refund tracking. Test provider downtime and delayed confirmations before enabling the feature.
- Separate development, staging and production projects. Use managed secrets, explicit allowed origins, restricted database privileges, request limits, redacted logs and dependency checks. Review privacy, tax, invoice, retention and payment obligations with qualified reviewers for each launch market.
- Build once per revision. Require backend tests, frontend unit tests and production build, migration rehearsal, database integration tests, browser journeys and dependency checks. Promote the tested artifact. Apply compatible schema changes first, run smoke tests, enable by tenant and retain the previous application release. Prefer corrective migrations for committed financial data.
- Track request IDs, tenant and outlet identifiers, latency, error rates, connection saturation, failed ticket delivery, payment discrepancies, paid-but-open orders, stock shortfalls and job age. Keep personal details and credentials out of telemetry. Assign an on-call owner and escalation path.
- Proposed pilot targets to confirm against hosting cost and demand — 99.9% availability during service, p95 below 500 ms for routine reads and 1 second for internal order writes at twice forecast peak, recovery within 60 minutes and at most five minutes of database loss. These are targets, not measurements. Reconcile any restored payment gap against external records before reopening.
- Rehearse internet loss, a stuck printer, database outage, duplicate payment report and suspected cross-tenant disclosure. Define who pauses affected operations, preserves evidence, communicates and approves restart. For offline fallback use numbered manual tickets and controlled reconciliation before re-entry.

## Release evidence checklist

- [ ] Automated fixture includes two tenants, three outlets in one, duplicate table labels, mixed roles, a revoked member, inactive outlet and a user in both tenants. Verify lists, detail, mutations, exports, aggregates and live updates.
- [ ] Concurrent and repeated actions produce one intended bill, payment, kitchen ticket and inventory movement. Test connection loss before and after commit.
- [ ] Finance approves sample invoices, corrections, partial payments and overnight close. Operations signs off on real devices and printer recovery.
- [ ] Database install, upgrade, restore and application rollback reports identify the tested revision and measured recovery time.
- [ ] Peak-load report includes one unusually busy tenant alongside a smaller tenant. Alerts have been delivered to the responsible operator in a drill.
- [ ] Product owner, engineering lead and restaurant operator review pilot evidence. Stop rollout immediately for data crossover, missing orders, duplicate collections or unexplained financial discrepancies.

Defer takeaway and delivery unless essential to the first customers, along with loyalty, aggregator integrations, autonomous offline sync, advanced procurement and predictive analytics. Keep the first milestone focused on a repeatable, recoverable restaurant shift.
