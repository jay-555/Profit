# Payment feature review

The feature branch includes a draft only at [multi_method_payments.sql](../supabase/drafts/multi_method_payments.sql). It is outside the migration and rehearsal inventories. No application startup step applies it. Do not enable a gateway against the current database.

## What is available before activation

Existing restaurant defaults and legacy cash, UPI and card recording continue to work against the existing schema. Setup → Billing shows the storage activation notice. The additional outlet form, transfer reservations, verification and gateway checkout require the draft schema. Legacy noncash recording remains an operator assertion until that cutover. The payment transaction report requires the draft as well.

## Regular Razorpay account in local test mode

Use a separate disposable database and a test tenant. Test captures update local invoices and financial reports even though the provider takes no real money. Never point this setup at a live restaurant database. Configuration alone does not install the draft SQL. Only enable after the draft has been reviewed and separately authorized for that test environment.

In the API project's .NET User Secrets, merge the following settings alongside the existing database and authentication settings. Replace the placeholders locally. TestTenantId is the UUID of the dedicated test row in public.tenants, distinct from the outlet UUID and Supabase project reference.

    "Razorpay:Enabled": "true",
    "Razorpay:AuthType": "ApiKey",
    "Razorpay:Mode": "test",
    "Razorpay:TestTenantId": "<test restaurant UUID>",
    "Razorpay:KeyId": "<regular test Key ID>",
    "Razorpay:KeySecret": "<matching test Key Secret>"

The development server rejects live keys, production environments and missing tenant bindings. The API key path disables the webhook endpoint even if a leftover webhook secret exists. No OAuth values are required. A test key must never be placed in a checked-in configuration file.

1. Restart the API in Development. Log in as the designated test tenant owner and select a billing outlet.
2. In Setup → Billing & Payments choose Verify & connect test account. This sends a read-only request to Razorpay and stores a scoped fingerprint of the public Key ID. It creates no charge.
3. Turn off restaurant defaults at the test outlet, select Razorpay Checkout and save. Check that Test mode appears on checkout. Submit a simulated payment and verify the ledger before settlement.
4. The browser return must pass signature verification. The server checks the captured amount, original order and INR currency. A background worker also checks pending orders and submitted refunds without a browser callback. Dismissing Checkout does not release an order that could still be paid.
5. Finish pending payments and refunds before rotating the test key or switching modes. Disconnect the test merchant first. Keep its account available for any historical refund follow-up. A different key cannot recover the original connection.

### Switch to partner OAuth

Set Razorpay:AuthType to OAuth, keep Razorpay:Enabled true and use the partner settings below. Remove the development key pair and tenant binding from the OAuth deployment. Connect each restaurant under its own authorization. Previous test-key transactions remain tied to the original account. OAuth remains the default when AuthType is omitted.

## Deployment gates

1. Inspect the target schema, role grants, current billing, order and session switches, and Supabase project identity. Reconcile legacy payments and corrections. Confirm the session, payment recording, service corrections, CRM, tips and dues prerequisites. No schema changes are authorized in this review.
2. Before any rollout, review the DDL, add a disposable PostgreSQL rehearsal and inventory entry, verify RLS and composite keys, and test existing data. Deploy compatible readers first and retire every old API writer at cutover. All writers must observe holds. Once the attempt table exists, direct noncash submissions require independent confirmation. Do not roll back to an old writer with money in flight.
3. For OAuth, validate restaurant ownership and partner access. Backend-only configuration keys are listed below. Keep secrets in the deployment secret store or local user secrets. Use a separate disposable test database and partner test application. Never connect test-mode payments to production invoices.
4. Confirm persistent, protected ASP.NET Data Protection keys shared by all replicas. Losing keys requires merchant reauthorization. Protect application logs, proxy query strings and error telemetry from codes and token data. Apply appropriate rate limits and CSP for the hosted Checkout script.
5. Confirm webhook delivery, actual capture, approval rights and settlement to the restaurant's own merchant account in test mode before live onboarding. Rehearse disconnection, expiry, failed token refresh, late payments and external refunds. Monitor unresolved payments, held amounts, inbox backlog and submitted refunds. Keep refund execution disabled until verified.

## Settings and routes

| Backend setting | Use |
|---|---|
| Razorpay:Mode | test or live, isolated by environment. Leave unset before schema activation. |
| Razorpay:ClientId, Razorpay:ClientSecret | Partner app OAuth credentials |
| Razorpay:RedirectUri | Exact allowlisted HTTPS Angular URL ending in /setup/billing. Signed-in tenant admin must return to the original restaurant with an outlet selected. The page removes the OAuth parameters and posts them to the authenticated callback. |
| Razorpay:WebhookSecret, Razorpay:PreviousWebhookSecret | Current signing secret and optional rotation overlap for POST /api/integrations/razorpay/webhooks |
| Billing:RefundExecutionEnabled | Off unless explicitly enabled. Existing approvals created before the cutover cannot execute. |

In OAuth mode the external webhook is a wake-up for server-side reconciliation. The worker checks the original merchant's order and accepts only exact INR captures. It never retries a refund POST automatically. OAuth disconnect removes local credentials. For OAuth also revoke the authorization in Razorpay. Use separate secrets for test/live and verify provider event payload support before activation.

- **Billing setup** uses tenant management permission. Outlets inherit the four existing flags. An override can add a receiving-account label, terminal, bank transfers and online checkout. A manual QR is an existing counter QR. The app does not provision a new QR. The settings page displays a public receiving label only. Do not put account credentials there.
- **Bill & Settle** retains the cash shortcut. Use “Split or pay another way” for additional tenders. A verified transfer reserves the amount until a user with collect and settlement rights confirms actual credit or rejects it with a reason. The shop must verify evidence in the merchant app or terminal. A customer screenshot is insufficient.
- **Invoice history** includes transaction reporting. Tenant managers may select all outlets. The report shows successful allocations with later refunds and collections. Shift close uses the actual date of cash movement and assumes tips remain in the cash drawer until close.
- **Refunds** use existing second-person approval plus tenant management and settlement authority for execution. A manual payout requires its actual reference. Never repeat a refund because of an unknown result. Check the provider, correction and local refund state.

## Acceptance checklist

- Verify two tenants, two outlets and restricted staff. Try stale settings versions, forged outlet headers, duplicate transfer references and concurrent cash versus online checkout.
- On a ₹1,200 issued bill, reserve ₹500 online, record ₹400 cash, verify ₹300 terminal, then capture the original ₹500. Expect three ledger entries, one settlement and no duplicate on replay. Test callback before webhook and webhook before callback. A dismissed browser does not release an order capable of later capture.
- Check tip, credit, later due collection, partial refund and reprinted receipt against transaction history. Test gateway response loss and failures after printing or releasing the table. Never collect a second time to release an already-paid table.
- Test desktop and mobile with long outlet names, masked references, denied roles, intermittent connectivity and keyboard navigation.

## Remaining release work

This build uses supervised staff checkout and existing permission groups. Guest phone links, embedded KYC, independently delegated verifier roles, payout reconciliation and automated dispute handling are outside this build. A remote order still payable after dismissal remains on hold. Resume it or escalate for provider review. Unmatched captures, external refunds, disconnected merchants and uncertain payout states require operator reconciliation. The webhook inbox is a notification log, not a bank settlement report. Normal refund tracking uses payment-specific provider lookups. A missing provider response must be checked manually if it cannot be matched. Table release remains a separate operation after settlement.

Provider references: [Partner OAuth](https://razorpay.com/docs/partners/technology-partners/onboard-businesses/integrate-oauth/integration-steps/), [webhook validation](https://razorpay.com/docs/webhooks/validate-test/), [refund API](https://razorpay.com/docs/api/refunds/).
