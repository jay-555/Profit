# Cashfree Embedded Partner sandbox

Use the active merchant created by the restaurant's **Start onboarding** flow in **Setup → Billing & Payments**. A restaurant has one Cashfree sandbox merchant. Each outlet can select Cashfree or Razorpay independently. A cashier sees **Online payment**. The API resolves the merchant from the authenticated restaurant and saves the connection on the attempt.

## Before activation

- Keep the API in Development with `CashfreePartner:Enabled` true and `CashfreePartner:Environment` set to `sandbox`. Store the test `CashfreePartner:PartnerApiKey` only in API User Secrets. Never copy it to Angular or the SQL files.
- The [Embedded Partner guide](https://www.cashfree.com/docs/partners/embedded/integration/gateway-integration) explains which accounts have Partner API keys and where to find the merchant ID. The partner flow uses the partner key and merchant ID. It does not need a merchant App ID, secret or OAuth client.
- Use a dedicated test restaurant and test database. A simulated capture changes the local ledger, receipts and reports. The gateway client uses the [Cashfree sandbox](https://www.cashfree.com/docs/partners/embedded/integration/gateway-sandbox-environment) and API version `2025-01-01`.
- Have the schema reviewed separately. For existing multi-method installations, **do not rerun the base payment script**. The partner path needs [partner onboarding](../supabase/drafts/cashfree_partner_onboarding.sql) and [sandbox gateway support](../supabase/drafts/cashfree_gateway_sandbox.sql). OAuth has a [separate optional schema](../supabase/drafts/cashfree_oauth_connections.sql). The gateway draft assumes the named constraints from the [base payment schema](../supabase/drafts/multi_method_payments.sql). Review any schema differences first. These files are drafts. No startup migration installs them.
- Restart the API after future storage activation. The recovery worker checks storage at startup. Keep test checkout unavailable on a live restaurant database.
- Follow [hosted web checkout](https://www.cashfree.com/docs/payments/online/web/redirect) to allowlist the checkout domain. Use the Partner Dashboard in **Test** mode. Under **Developers → Webhooks**, register `https://<public-api-host>/api/integrations/cashfree/webhooks` for payment success, failed, user dropped and refunds. The API verifies the timestamp and original bytes using the partner key. Signed notifications schedule a provider lookup. Browser redirects and webhook payloads alone cannot settle a bill.

## First test after separate approval

1. As owner, open **Setup → Billing & Payments → Cashfree**. Choose the appropriate method below. The backend checks the exact merchant ID, merchant activation and PG activation before linking an existing ID or completing OAuth. Saving online settings checks activation again.
   - **Link existing merchant** uses the ID from Partner Dashboard → Test → Merchants. The merchant email must match your sign-in email. Review the pending record shown before choosing **Verify and link**. Active and payment-bound merchants cannot be replaced here.
   - **Connect with OAuth** opens the Cashfree consent page. Return in the same tab and restaurant. If authorization expires, reconnect. If the provider declines onboarding links, use this path or link an existing ID.
   - **Start onboarding** is for new merchants when Cashfree has enabled onboarding links. Finish sandbox KYC, then refresh the status.
2. Select the test outlet. Turn off **Use restaurant defaults**, enable **Online payment**, choose **Cashfree · Sandbox** and save. Leave another outlet on Razorpay or offline payments.
3. Issue a test bill, choose **Other payment methods** when shown, enter at least ₹1 and a ten-digit sandbox mobile number, then choose **Online payment**. Try closing Checkout and resuming the same attempt. Verify the original order ID is reused.
4. Complete a simulated payment. Match the bill ledger against [payments for the order](https://www.cashfree.com/docs/api-reference/payments/latest/payments/get-payments-for-order). Verify one entry after a browser return and duplicate webhook. Test a cash split, two devices, a network interruption and a change of outlet default. Confirm another tenant cannot see the attempt. Only a verified paid order and a matching captured INR payment can be posted.
5. With refund execution enabled, test a separately approved partial [refund](https://www.cashfree.com/docs/api-reference/payments/latest/refunds/create). Match the original payment, order, amount and refund ID. If the result is uncertain, check the provider dashboard and existing correction. Do not create a second refund.
6. Test receipt, settlement, table release and shift close. A dismissed checkout can remain payable. Wait for verified expiry or termination before recollecting a held amount.

## Limits

The normal path for this sandbox is Embedded Partner authentication. An existing [OAuth connection](https://www.cashfree.com/docs/partners/embedded/oauth-flow) uses its separate bearer token. Expired OAuth grants require reconnection. There is no automatic OAuth refresh or live Cashfree endpoint. Resolve outstanding payments before disconnecting or changing merchants. Missing or ambiguous provider responses require reconciliation.
