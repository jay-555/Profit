# WTR-5.1 — Additional rounds and session estimates

Baseline 57fd9ea (PR #172). The [delivery plan](wtr-0-delivery-and-acceptance.md) assigns estimates to WTR-5. The [dispatch audit](wtr-4-1-kitchen-dispatch-audit.md) also carries forward additional rounds. Both use the same session and order identities.

## Existing behavior and gaps

- OrderWorkspaceComponent.createDraft uses the existing waiter no-other-draft check and persisted creation identity. Preserve the identity through uncertain outcomes. The Start cart action can be offered while viewing a confirmed order. It does not establish that the previous dispatch succeeded or that billing is still open.
- Keep one new order ID per round. Preserve the order/station and unique order-item constraints. The isolated browser regression compares earlier ticket lines after a later dispatch, including a repeat of the same dish with different instructions.
- The fixture creates later orders through the POS-authorized API after paying a legacy bill. This covers ticket isolation only. It cannot establish that a waiter may open a new round after payment. Keep live rollout blocked until the session billing safeguards are in place.

## Calculation boundary

SessionPayableCalculator receives a complete server snapshot. It uses the current checkout policy across all confirmed lines, including unserved food. Draft amounts exclude tax. No confirmed rounds means no payable estimate. The revision includes sorted order versions, item snapshots and tax inputs. It identifies equivalent calculation inputs across reads. It is neither proof of authorization nor a lock.

## Next implementation gates

1. Read all orders, item and modifier snapshots, current supported tax policy, active session and invoice state in a single consistent database snapshot. Enforce dining:payable_read and tenant, outlet and session access. Verify independent order and line counts. Fail closed on unsupported policy, missing rows or existing invoices. Do not use the paged UI list as input.
2. Before exposing a new waiter round, enforce prior dispatch and financial eligibility under the same transaction lock as creation. Preserve same-ID retries. Test two waiters racing, lost responses, a pending dispatch, frozen sessions and existing drafts. Exercise an unpaid second round through the waiter UI.
3. Show draft subtotal and confirmed estimate separately. Invalidate on scope change, mutation, disconnect and stale responses. Retain checkout's served requirement and reserve consolidated issuance and settlement for WTR-6.
