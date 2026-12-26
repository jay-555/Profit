# Phase 10.8d — Security and authorization review

Decision: NO GO. Review scope: KOT controller, existing HTTP authorization fixture, repository isolation assertions, database security gate and kitchen notifier configuration. This is a source review, not a penetration test or hosted attestation.

| Control | Evidence / remaining requirement |
|---|---|
| JWT signature, issuer, audience, expiry | Existing synthetic JWT negative tests on list endpoint; repeat with real hosted identity and all mutations |
| Tenant membership and role | RequireTenant, TenantManage, RequireOutlet; owner-only initial release; existing denied membership/staff/viewer tests |
| Outlet header | New five-case theory covers missing, malformed, duplicate, inactive and foreign outlet on all seven routes with flags enabled; repository must not be reached |
| Repository scope | Existing fixture tests wrong outlet, unknown actor and unrelated tenant; two independently populated tenants and real membership revocation remain required |
| Input and concurrency | Existing version, status, pagination and rollback assertions; HTTP malformed payload and resource limits need independent verification |
| Database access | RLS and effective table/column grants gate for anon/authenticated; hosted backend identity, inherited privileges and legacy writers unverified |
| SignalR | Per-recipient authorization and payload-free invalidation; actual post-commit delivery and cross-tenant/revocation race testing outstanding |
| Secrets and logging | Synthetic test signing key is fixture-only; review deployed secrets, access-token query redaction, exception logging and repository history before release |
| Feature flags | Base defaults off; development AutoMigrate override and hosted effective configuration remain blockers |

Do not grant kitchen staff or waiter access by relaxing TenantManage. Design explicit scoped permissions and tests first. Do not expose service-role credentials to Angular. Review request rate limits, ticket list fan-out, database lock contention and audit retention before activation.

New tests are not yet executed. All final CI results must correspond to the final candidate SHA. Phase 9.15 and 9.16 remain mandatory. No hosted changes, permission changes or deployment authorized.
