# EMP-6G — staging validation and release evidence

Merged dev POS/payment changes without dropping employee checks. Added explicit false defaults for all three employee gates and disposable HTTP assertions for permission override expiration and owner-scoped audit access. These are automated pre-staging checks, not hosted sign-off.

## Evidence required before hosted staging

- All CI checks green on the current merge commit, including eight mandatory database/HTTP fixtures, provider tests and the combined POS/employee browser baseline.
- Reconcile hosted schema/migration history with the candidate package and generate versioned migration only after dependencies are verified. Take backup and document forward repair.
- Explicitly authorize an isolated staging deployment and test accounts; verify project/environment and restrict callback URLs and email recipients.
- Test initial flags off; then enable intent, acceptance and delivery only for the approved staging environment. No real employee recipients.
- Verify new-account invite, existing-account SMTP, unconfirmed-account recovery, verified password setup, explicit acceptance, tenant and outlet isolation, custom role grants, expired permission override, deactivation, cancellation and replacement, audit access, duplicate operation and uncertain delivery.
- Verify POS orders, kitchen, payment, receipt and settlement regressions on same revision.
- Disable all three employee gates after test and record commit, migration fingerprint, test evidence, operator approval and outstanding issues. Do not record secrets, tokens, personal data or SMTP passwords.

Hosted deployment, live provider checks, database reconciliation, recovery of unsaved requests and release approval remain outstanding. Do not enable production flags based solely on CI.
