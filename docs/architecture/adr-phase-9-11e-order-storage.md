# ADR — Phase 9.11e: Order storage reconciliation

Status: proposed, requires explicit architecture approval before migration promotion/activation.
Evidence: merged PR #130, commit 58543151ade1620ce0e9709f4cd5acdc32198858; hosted BhookDesk read-only column and FK audit. No hosted mutation.

## Decision
Recommend Phase 9 restaurant_orders and its three child tables as the sole writer model for new session-based dine-in orders. Preserve V1 orders, order_items, order_item_modifiers, order_events, kot_tickets and order_payments unchanged during reconciliation. No dual writes, automatic backfill, fabricated sessions, deletion or renaming. V1 retention is transitional, not a second active ordering system. Before enabling Phase 9, identify and disable legacy writers (including Data API, RPC, triggers and external clients) through separately reviewed changes; preserve authorized historical reads. Resolve any legacy active orders through an approved test-data disposition or supported legacy workflow, not status rewriting. The two existing test orders are ready and in_kitchen; neither is terminal.

## Evidence and alternatives
OrderRepository uses restaurant_orders for scoped create/read/cancel and versioned mutations. LiveDiningRepository checks restaurant_orders for unresolved draft/confirmed orders before session close; it does not check V1. Repository tree has OrdersController and OrderRepository, kitchen station and payment preference modules, but no identified legacy order repository or KOT/payment transaction controller. This is not exhaustive proof of absent writers. Hosted V1 child FKs reference orders and order_items; order_items.kot_id references kot_tickets. Cascading deletion makes destructive replacement unsafe. Existing V1 migration journal entry has no corresponding file on audited branch; recover provenance separately.
Alternatives: adapt Phase 9 to V1 (large changes to session, concurrency and audit contracts); immediate replacement (loses data/dependencies); permanent dual storage (divergent totals and lifecycle). Transitional preservation minimizes immediate changes while allowing future consolidation.

## Column crosswalk (analysis only, not a migration)
| V1 | Phase 9 | Rule |
|---|---|---|
| orders.id,tenant_id,outlet_id | same names | preserve identity only in an explicitly approved future import |
| table_id,table_label,guest_count | session_id | no deterministic mapping; historical assignment evidence required |
| created_by nullable | created_by required | do not invent actor |
| created_at,updated_at | same | preserve timestamps if import approved |
| order_number,order_type,customer fields,notes | no equivalent | retain V1; future requirements |
| subtotal,discount_total,tax_total,service_charge,grand_total,tax_mode,gst_scheme,payment_status,closed_by,closed_at | no equivalent settlement fields | retain V1; Phase 9 subtotal derived from snapshots, not settlement |
| no currency/version | currency/version | do not fabricate historical currency or version sequence |
| order_items identity, menu_item_id,variant_id,item_name,variant_name,tax_category,unit_price,quantity | corresponding fields | validate bounds and scoped parent |
| special_instructions | notes | validate length; preserve original |
| modifier_total,line_total,status,void_reason,kot_id,station_id,item timestamps | no direct equivalent | retain historical semantics |
| order_item_modifiers.price | unit_price | verify per-unit semantics; nullable source option cannot be invented |
| order_events.actor_user_id,created_at | actor_id,occurred_at | actor required; event metadata and original event types preserved in V1 |
| no event version | version | cannot infer trustworthy audit sequence without explicit import rules |

## Status crosswalk
open: ambiguous draft versus confirmed; in_kitchen/ready/served: fulfillment states, not direct Phase 9 transitions; completed/cancelled: superficially similar terminal labels but settlement and audit semantics require verification. No automatic mapping. Phase 9 draft -> confirmed or cancelled; confirmed -> completed is future workflow, not currently exposed. Session closure blocks draft and confirmed. Confirmation is not kitchen dispatch, payment or completion.

## Future KOT and payment integration
Existing kot_tickets.order_id and order_payments.order_id reference V1 orders, not restaurant_orders. Do not insert Phase 9 IDs into these tables or repoint FKs in place. Phase 10 should design scoped KOT header/line references to Phase 9 order and item identities, independent fulfillment states, idempotent dispatch and transactional audit. Future settlement should define tax/discount snapshots, payment allocation, refunds, completion and session closure invariants. No implementation in this ADR. Non-dine-in ordering remains out of Phase 9 scope.

## Release gates
- Approve ADR explicitly; merging documentation alone does not authorize hosted DDL or activation.
- Inventory actual legacy writers and effective grants, policies, RPCs, triggers, views and external clients; verify read retention and disable competing writers.
- Recover V1 migration provenance; clean and upgrade rehearsals must preserve legacy schema and records or document approved baseline differences.
- Resolve active legacy test orders by approved disposition before activation; ensure no live session can bypass unresolved legacy orders.
- Promote four Phase 9 tables only after assignment and catalog dependencies; verify RLS, no client grants, scoped constraints, version/audit and rollback.
- Keep feature flags off; no deployment or direct journal edits. Rollback before activation leaves legacy intact; after activation stop new writes and preserve Phase 9 records, never drop tables to roll back.
- Verify authenticated API/browser/SignalR and two-tenant isolation in later phases.
