# WTR-5.2 — Session payable API

GET `/api/tenants/current/dining/sessions/{sessionId}/payable` returns an uncached INR estimate for an active session with no issued bill. Amounts are integer paise. A null confirmedPayableMinor means no confirmed orders. draftSubtotalMinor excludes tax. issued is always false on success. Use asOf for freshness and revision for comparison within one authenticated scope. Invalidate on scope or connection changes. Never substitute zero on error.

The named policy and transactional repository both require tables:read, orders:read and dining:payable_read. Tenant, assigned outlet and actor come from server context. The catalog keeps the payable key reserved. Orders, KOT, billing and Billing:SessionEstimatesEnabled must all be enabled. Only the disposable browser rehearsal opts in and supplies the synthetic waiter grant. Production activation requires separate grant review, migration and rollback rehearsal.

The query runs as one statement under READ COMMITTED after shared authorization locks. It includes all rounds regardless of UI pagination. Unserved confirmed lines use the checkout category policy. Issuance still requires served items. No invoice numbers, bills, payments or order changes are created. A missing scoped session returns 404. Closed, completed or billed sessions return 409. Missing configuration or unsupported data returns 503.

Local checks covered HTTP denial, controller scope and feature gating, calculator parity, and the raw SQL using an in-memory PostgreSQL fixture with 53 rounds. Run the isolated browser rehearsal to verify the full authorized HTTP and Npgsql path against the migrated database before rollout.
