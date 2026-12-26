# POS-0 — Dine-in workspace architecture and implementation contract

Status: proposed for review; no runtime feature or hosted deployment. Baseline dev: 654b7bb75fb529ad85a2159b93891345507fe817. PR #162 is merged; its last pre-merge five checks and six disposable integration fixtures passed, but this dev SHA has no recorded checks. Reported local backend/frontend build errors have not been supplied or reproduced. Establish fresh CI and resolve any reproducible failures before live integration.

## Goals and boundaries
POS is a touch-friendly operational entry point for Indian restaurant staff, not a second order engine. MVP is dine-in, INR, existing active outlet and dining session, optional customer, menu selection, draft, confirmation, KOT and existing bill preview/issuance. Manual payment, receipt and completion are later gated milestones. No new POS persistence, no offline mutation queue, no takeaway/delivery, discount, refund, split invoice, gateway or shift accounting in POS-1. Preserve existing Live Tables, Kitchen, Menu, Pantry, Setup and session deep links. No changes to hosted Supabase, permissions, flags or production configuration in POS-0.

## Repository audit and ownership
| Capability | Existing source | Decision |
|---|---|---|
| Auth/tenant/outlet | core/auth/permission.guard.ts, permission.service.ts; core/tenant/outlet-selection.service.ts | reuse, never infer access from role name |
| Dining and customer | LiveTablesService, LiveTablesController, DiningCustomerComponent | reuse scoped table/session/customer operations |
| Menu and prices | order-workspace.component.ts, order-menu.ts, OrdersController effective-prices and modifier-validation | reuse catalog and server pricing |
| Draft/order recovery | OrdersService, order-workspace.store.ts, order-recovery.ts | extract/share existing behavior; one store instance per active order |
| Kitchen | kot-dispatch.component.ts, KotController, LiveTablesRealtimeService | reuse dispatch/version/idempotency and scoped invalidation |
| Billing | checkout.component.ts, CheckoutBillingController | preserve existing restrictions and preview/issue/read/history |
| Payments | payment-preferences.service.ts, PaymentPreferencesController, phase-11-billing-roadmap.md | preferences are not payment recording; verify ledger/API before implementing |
| Routing | app.routes.ts, desk-access.ts, restaurant-shell.component.ts | no dedicated POS route today |

## Routes and authorization
Proposed /pos entry requires all orders:read, menu:read and tables:read for dine-in; use the same shared predicate for sidebar and direct navigation, plus auth, tenant and setup guards. Active outlet must be validated independently. Existing /orders/session/:sessionId?outlet=<id> stays supported. Proposed /pos/session/:sessionId?outlet=<id> is only introduced when sharing the existing workspace/context and canDeactivate behavior is proven; do not mount a second writable store. A query parameter is not authorization. Start with /pos selecting a session; reuse existing workspace route in POS-2 if shared extraction is not ready. POS-1 preview must be explicitly marked sample-only and must not call business APIs or write orders; normal auth/setup navigation can still use its existing services.

| Action | Required existing grant |
|---|---|
| Read POS | orders:read + menu:read + tables:read |
| Open session | tables:manage |
| Customer lookup / attach | guests:read / guests:manage; apply existing combined UI checks |
| Create draft | orders:create |
| Add, modify, confirm | orders:update |
| Cancel draft | orders:cancel |
| Dispatch / view kitchen | kot:create / kot:read |
| Change kitchen status | kot:update_status |
| Checkout preview/read/issue | current CheckoutBillingController tenant:manage plus current repository/outlet checks; UI must not suggest billing:read alone authorizes checkout |
| Collect/refund | payments:collect / payments:refund reserved, not enabled |
| Future cashier issue | billing:checkout reserved; separate contract and enforcement review |

Server reauthorizes every operation and validates tenant/outlet/user/session/order scope; no broad tenant:manage grant to cashier. Explicit permission denies and expired overrides respected; fail closed if schema or membership data unavailable. Clear stale view and disable writes on revocation. Test custom role with assignment and denial in second outlet and tenant.

## Interaction and responsive contract
Desktop (>=1200px): existing shell, header outlet/table/customer, three panes categories ~15%, menu ~45%, cart ~40%; flexible minimum widths and independent scrolling. Tablet (768–1199px): horizontal categories, menu/cart split or cart drawer depending on width. Mobile (<768px): full menu, horizontal category chips, sticky cart summary opens accessible dialog; no horizontal overflow at 360px. Use existing BhookDesk tokens, 44px targets, labels/focus restoration, keyboard navigation, text+icon status, INR currency, veg/non-veg markers; never encode status solely by color.

Desktop wireframe:
    [Outlet | Dine-in | Table/session | Customer]
    [Categories] [Search / menu cards] [Current order]
    [Filters   ] [Variants/modifiers ] [Qty / notes  ]
    [          ] [                  ] [Subtotal      ]
    [          ] [                  ] [Hold | KOT | Checkout]
Mobile: [Outlet/table] [Search] [Category chips] [Menu grid] [Cart count / subtotal / open cart]. Dialog contains cart, actions and close control. Takeaway/delivery/payment actions unavailable until backed by approved service; no mock success in a real operation.

## State and lifecycle
Scope = tenant + validated outlet + authenticated user + active session. Session/table and selected order are distinct. Available table -> open session (guest count validated) -> select/create draft -> edit server-backed lines -> explicit confirmation -> dispatch confirmed order with stable dispatch ID -> kitchen start/ready/serve -> eligible bill preview -> explicit issue -> future payment ledger -> future atomic settlement/completion -> explicit session close -> cleaning -> ready. Multiple orders per session; one bill per confirmed order initially. Confirmed/cancelled orders read-only under current contract; additional items use new draft. Hold means saved server draft, not a local payment/order copy. KOT requires confirmed order; bill requires served kitchen tickets under current policy. No premature completion, auto-close or payment on UI state alone.

Use existing optimistic version checks, stable create/dispatch/issue operation identifiers, scoped recovery keys and read-after-uncertain-response. Ignore stale async responses when scope changes; preserve unsaved edits with navigation/outlet blockers, but security revocation overrides dirty state. Distinguish loading, empty, unavailable, unauthorized, stale conflict, pending recovery and offline; do not retry with new IDs after ambiguous success. Prices, tax and totals authoritative on server, minor units for billing, no hardcoded GST. Do not show authoritative invoice totals before eligible preview. Never store payment secrets or customer details in logs.

## Delivery gates
| Phase | Scope | Acceptance |
|---|---|---|
| POS-0 | architecture + CI baseline | reviewed contract, all five PR checks green, unresolved build/hosted/security risks listed |
| POS-1 | UI-only prototype | /pos, consistent sidebar, responsive layout, fixture catalog/cart and clearly simulated interactions; no business API writes; permission/no-access states; unit and browser tests |
| POS-2 | dining/customer context | active outlet/session verified, open/resume, optional customer, scope clearing and switch guard; existing deep links still work |
| POS-3 | menu/order | effective prices, variants/modifiers, draft/hold/resume, notes and recovery reuse; no duplicate engine; stale/version tests |
| POS-4 | KOT | confirm then dispatch, ticket status, same-ID recovery and realtime invalidation |
| POS-5 | bill | preview/issue/retrieve/history; preserve authorization, eligibility and immutable snapshots |
| POS-6 | payments/settlement | separate financial ADR and reviewed ledger; cash/UPI/card recording, receipts, completion; explicit permission activation only after enforcement |
| POS-7 | release | full backend/angular/browser/disposable integration, custom-role/outlet revocation, customer isolation, populated upgrade, hosted provenance and staging smoke |
| POS-8 | post-MVP | non-table orders, takeaway/delivery model and separate review |

POS-1 tests: owner and permitted custom role see entry; denied user cannot navigate; no active outlet and no items states; category/search, quantity and customization demo, cart totals labelled illustrative, mobile 360/768/1280 layouts, keyboard/focus, no business writes, existing navigation tests updated without broadening grants. No changes to production flags.

## Release blockers and decisions
Orders:Enabled, Kot:Enabled, Billing:Enabled and Billing:IssuanceEnabled are false in checked-in appsettings.json; actual hosted settings unverified. Phase 9.15/9.16 and permissions-upgrade-release-gates.md remain mandatory before activation. Customer schema is ordered pending DDL, not proof of hosted migration. Read-only hosted migration audit, backup/restore and database-before-API sequence require separate approval. CI uses disposable PostgreSQL only, not hosted credentials. Build baseline is checked on this PR; no claim of local or staging success. Existing CI is PR-triggered; add dev push triggers to orders validation, browser and disposable rehearsal to catch post-merge drift. No deployment workflow changes.
