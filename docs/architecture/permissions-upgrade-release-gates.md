# Permissions upgrade release gates

Do not deploy or enable the revised API before the target database has the reviewed `20261207063200_tenant_role_permissions.sql` migration and the ordered customer schema candidate applied and verified. The customer schema depends on the scoped dining-session key; its pending SQL is rehearsal-only until an approved hosted migration plan exists.

1. Rehearse fresh installation and upgrade from a populated pre-permissions schema in disposable PostgreSQL. Preserve existing owners, roles, active/inactive memberships and staff outlet assignments. Verify effective permissions for each role, deny precedence and expiry, and cross-tenant/outlet denial.
2. Verify `hospitality_private.effective_permissions(uuid)` exists and is executable only by intended backend principals; verify customer RLS and direct client grant restrictions. Missing or incompatible schema blocks the rollout; never substitute broad permissions or fallback owner access.
3. Run backend, Angular, disposable PostgreSQL and browser regression gates on the reconciled PR head, including authenticated custom-role and outlet revocation cases.
4. Before any separately approved hosted upgrade, take and verify a backup, record migration ordering and rollout/rollback procedure, apply database changes before starting the new API, and verify membership selection and authorization with scoped accounts. Do not enable features or apply hosted migrations as part of PR remediation.

Status: requirements only; no hosted changes or successful runtime validation are asserted.
