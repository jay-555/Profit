# Checkout security acceptance — NO GO

Scope: PR 160, disposable CI only. Prior a4779d1 workflows passed; 4cfce01 workflows were in progress at review. New revocation assertions and dependency workflow are not yet verified.

- Controller requires tenant, outlet and tenant-manage permission; repository reauthorizes owner under transaction row locks. Revocation between preview and issue is covered by new assertions, not an in-flight lock race or same-actor successful issuance replay after revocation.
- Billing schema gate checks six tables for RLS, absence of policies and effective anon/authenticated table and column grants. Hosted catalog and service identity remain unverified.
- Orders/KOT/Billing flags gate reads and issuance; separate issuance flag gates writes. Keep all billing flags off until approved release. Hosted overrides unverified.
- Earlier npm summary reported 49 findings (3 critical, 15 high, 29 moderate, 2 low). This is historical, not current advisory evidence. New workflow collects full/runtime npm and NuGet test-project graph reports; high/critical findings block the workflow. Inspect advisory paths and deployment reachability, remediate with compatible upgrades and rerun regression. No automatic force upgrades. Audit other deployable projects separately if outside the test graph.
- Financial snapshots and actor IDs are owner-scoped; review browser storage, logging, caching and retention before release. No real browser-to-database or bidirectional populated bill isolation evidence yet.
- Required before release: exact-head CI and audit artifacts, dependency remediation, hosted migration and role verification, approved tax/receipt policy, Phase 9.15/9.16 gates, real authenticated smoke tests and separate activation approval.
