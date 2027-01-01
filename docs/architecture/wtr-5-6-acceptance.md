# WTR-5.6 — Acceptance and release decision

Target dev after PR #172. Review this phase as gated functionality. Keep the production waiter route, reserved dining permissions and session estimate switch inactive. No hosted migration is part of WTR-5.

## Disposable rehearsal

The isolated browser workflow activates only its temporary checkout and synthetic waiter role. It exercises the following sequence in one session.

1. Save two teas, confirm tea and customized coffee, recover interrupted confirmation and dispatch, and check both stations. The first estimate is ₹409.50 including tax.
2. Start an empty mobile cart. Cancel that unused draft as owner. Race two waiters without a browser-only safeguard, verify one winner, same-ID replay and cross-actor rejection.
3. Add two teas to the winning unpaid round. Check ₹200 draft separately from ₹409.50 confirmed. Verify ₹619.50 after acknowledgment, including a notification-driven browser update before the periodic refresh.
4. Race dispatch, verify one ticket, line and event, compare earlier snapshots and recheck the estimate. Check that later preparation transitions preserve the original instructions.
5. Exercise legacy POS preview and payment for the first order only. Check denial of new waiter rounds and estimates after issuance, 51-order pagination, and revoked assignment denial. POS creates additional empty fixture rows solely for pagination.

## Release boundary

The legacy ₹409.50 order payment is deliberately distinct from the ₹619.50 session estimate. The second order remains outstanding. WTR-6 must cover consolidated invoice issuance, settlement, active-draft races with checkout and session closure before enabling live multi-round service. Verify custom role classification, dormant grants, revocations and rollback before activating any new permission.

For review, require Orders validation, Phase 9 browser smoke and Phase 9 database rehearsal on the final commit. Confirm that isolated acceptance ran and SQL persistence assertions completed. A skipped database run does not count as a pass.
