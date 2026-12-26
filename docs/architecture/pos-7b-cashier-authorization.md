# POS-7B — Cashier authorization activation contract
Baseline: merged PR 163, dev c50a3d8f98ea8f703829a4717d8e4bf82481d916. All five pre-merge checks passed. This first change is deliberately contract-only; reserved permissions remain inactive until coordinated enforcement and migration tests land.

| Action | Required permissions (all) |
|---|---|
| Invoice detail, order lookup, audit, receipt, payment ledger | billing:read |
| Preview and issue invoice | billing:read, billing:checkout |
| Record or replay payment | billing:read, payments:collect |
| Complete order | billing:read, billing:checkout, payments:collect, orders:update |
| Close session | tables:manage |
| Edit payment/receipt preferences | tenant:manage |

Every financial endpoint must require authenticated active tenant and active outlet, AllowAssigned=true, and explicit staff outlet assignment for nonowners; repository repeats the identical permission checks in the transaction. Read-only payment preference projection must be available to collection-authorized operators without granting settings mutation. No cashier role grants by name, no implicit admin/staff grants, no fallback to tenant:manage. No refund or discount activation. Existing owner access preserved by a coordinated additive versioned migration updating existing owner roles and future tenant role seeding; do not rewrite applied migrations. Existing custom roles and overrides must be reviewed for previously dormant grants before activation; never silently activate stored reserved permissions. Keep flags off until migration provenance and security gates pass.

## Implementation slices
7B.1 contract and static boundary audit (this PR commit).
7B.2 coordinated permission catalog, owner seed migration, role configuration, API and repository enforcement, and read-only preferences projection.
7B.3 UI capability gating, explicit checkout/collection/settlement controls and owner/custom-role fixture updates.
7B.4 real authenticated assigned cashier positive/negative tests, revoked and expired grants, cross-outlet/tenant denial, owner regression and direct repository bypass denial. Rehearse clean and populated upgrade. Do not activate any hosted flags or run hosted SQL.

The current API uses tenant:manage and owner-only RequireOutlet. Repository read paths use BillingRead; write paths use TenantManage. These are not equivalent to the proposed contract. No claim of cashier access until 7B.2–4 pass. Historical receipt navigation and mid-operation revocation are separate POS-7 release work. 
