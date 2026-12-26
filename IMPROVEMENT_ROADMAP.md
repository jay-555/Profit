# HospitalityOS — Prioritized Architecture, Integration & UX Improvement Roadmap

**Audit Date:** 2026-12-11  
**Strategy:** Controlled modular monolith refactoring — connect existing systems, eliminate bugs and duplication, unify UI/UX, and unlock end-to-end restaurant operations without breaking verified functionality.

---

## Priority Matrix Overview

| Phase | Goal | Impact | Risk if Skipped |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Fix active security/auth/logic bugs & promote staged migrations | Critical | Non-owners blocked in Pantry; Managers blocked in Checkout; setup & replay bugs |
| **Phase 1** | Multi-Tenant Outlet-Scoped RBAC & DB-Driven Tax/Billing Policy | Critical | Cannot assign outlet-specific roles; new tenants fail billing preview without `appsettings` edits |
| **Phase 2** | Connect Business Core: POS Channels + Split Payments + Auto Inventory Deduction + Live Dashboard | Very High | Split bills fail; stock never deducts on sales; dashboard KPIs remain static dashes |
| **Phase 3** | Payment Service Integration (Direct Merchant Razorpay/Cashfree + SaaS Subscriptions) | High | No automated UPI/Card collection or subscription monetization |
| **Phase 4** | Unified Design System, Consolidated POS/Floor UI & Guided Onboarding | High | High UX friction across 3 floor UIs, inline styles, CSS budget breaches |
| **Phase 5** | ERP Depth: Purchase Orders, Stock Transfers, CRM Loyalty & Financial Reports | Medium-High | Manual purchasing/reconciliation, limited customer retention & P&L visibility |

---

## Phase 0 — Immediate Bug Fixes & Migration Stabilization (Week 1)

### Phase 0 Status & Completed Fixes
1. `InventoryController` endpoints now set `[RequireOutlet(AllowAssigned = true)]`, and `CreateItem` sets `[RequireOutlet(AllowAssigned = true, Optional = true)]` so assigned non-owners can operate Pantry and `CreateItem` honors optional `X-Outlet-Id` par setup *(Completed)*.
2. `InventoryRepository.ApplyInboundMovementAsync` commits cleanly on `idempotency_key` replay *(Completed)*.
3. `BillingPreviewController` guards null `TenantId`, and `OutletSelection.TryParse` accepts `string?[]` eliminating `CS8620` compiler warnings *(Completed)*.
4. Note: `20261210000002_restaurant_staff_roles.sql` intentionally withholds `billing:checkout` / `payments:collect` from `manager` per `RestaurantRoleAuthorizationTests` & `RestaurantRoleTemplatesTests` (separation of duties vs `cashier`).
5. Remaining item: `supabase/pending/*` schemas stay under `supabase/migration-inventory.json` CI rehearsal governance until coordinated cutover.
* **Backend:**
  * [InventoryController.cs](file:///d:/Profit/backend/src/HospitalityOS.Api/Controllers/InventoryController.cs): Add `AllowAssigned = true` to outlet endpoints and optional outlet header handling on `CreateItem` (or explicit route param).
  * [InventoryRepository.cs](file:///d:/Profit/backend/src/HospitalityOS.Infrastructure/Persistence/InventoryRepository.cs): Check `idempotency_key` before `LockOrCreateBalanceRowAsync` or commit cleanly on replay.
  * [RestaurantSetupController.cs](file:///d:/Profit/backend/src/HospitalityOS.Api/Controllers/RestaurantSetupController.cs): Scope outlet setup methods genuinely to `IOutletContext.OutletId` or remove misleading `/outlet` aliases until per-outlet setup repository methods exist.
  * [BillingPreviewController.cs](file:///d:/Profit/backend/src/HospitalityOS.Api/Controllers/BillingPreviewController.cs): Guard `tenantContext.TenantId is not Guid`.
  * Fix `CS8620` warnings in `OutletResolutionMiddleware.cs` and `OutletContextController.cs`.
* **Testing:** Add integration tests verifying non-owner `Manager` can execute both `Inventory` stock operations and `CheckoutBilling`/`BillPayments` in assigned outlets only.

---

## Phase 1 — True Outlet-Scoped RBAC & Self-Serve Billing Policy (Week 2) — *Implemented*

### Goals & Status
1. **Role-per-Outlet Assignment:** Allow a user to be **Manager in Outlet A** and **Cashier in Outlet B** *(Implemented in `20261211000001_outlet_scoped_roles_and_tax_policies.sql`, `StaffOutletAssignments`, `TenantResolutionMiddleware`, `LiveDiningRepository`, `OutletContextController`, `StaffOutletAssignmentsController`, `TenantService`/`PermissionService`, `MembersComponent`)*.
2. **Eliminate `appsettings` Tax Policy Dependency:** Replace `IConfiguration` `Billing:Policies:{TenantId}:{OutletId}` with PostgreSQL tables managed cleanly in Setup UI *(Implemented in `public.outlet_tax_policies`, `OutletTaxPolicyRepository`, `OutletTaxPolicyController`, `BillingRepository`, and `OutletTaxPoliciesComponent` under `BillingSetupComponent`, keeping `IConfiguration` fallback when `outlet_tax_policies` has no rows)*.

### Proposed Architecture & DB Changes
* **Database:**
  * Alter `public.staff_outlet_assignments` to add nullable `role_id uuid NULL` referencing `public.tenant_roles(tenant_id, id)` (falling back to `tenant_members.role_id` when null for backward compatibility).
  * Update `hospitality_private.effective_permissions(target_member uuid, target_outlet uuid DEFAULT NULL)` so authorization resolves outlet-specific role grants + member overrides.
  * Add `public.outlet_tax_policies` (`tenant_id`, `outlet_id`, `tax_category`, `treatment`, `price_mode`, `cgst_bps`, `sgst_bps`, `igst_bps`, `approved`, `updated_by`) seeded by default when outlets configure Regular (`5%`) or Composition (`0%`) GST in Setup.
* **Backend:**
  * Extend `OutletResolutionMiddleware` + `PermissionHandler` so active permissions reflect the selected `X-Outlet-Id` role when `[RequireOutlet]` applies.
  * Refactor `BillingRepository.cs` and `BillingRepository.Receipt.cs` to read tax policy and seller legal details directly from `outlet_tax_policies`, `outlets`, and `tenants` (keeping `IConfiguration` fallback only for legacy test compatibility if present).
  * Activate `Manager`, `Cashier`, `Waiter`, `KitchenStaff`, `Accountant` safely in `AppRoles` & `rbac.models.ts`.
* **Frontend:**
  * Enhance `MembersComponent` / `MemberAccessComponent` to pick a role per assigned outlet.
  * Enhance `BillingSetupComponent` so admins configure/preview tax categories directly without touching server JSON configs.

---

## Phase 2 — Connect Business Modules: Split Payments, POS Channels & Auto Inventory Deduction (Weeks 3–4) — *Core Implemented*

### 2.1 Partial / Split Billing & Error Consistency *(Implemented)*
* **Backend:** Updated [PaymentCalculator.cs](file:///d:/Profit/backend/src/HospitalityOS.Application/Billing/PaymentCalculator.cs) + [BillingRepository.Payments.cs](file:///d:/Profit/backend/src/HospitalityOS.Infrastructure/Persistence/BillingRepository.Payments.cs) to support partial/split tenders (`paidMinor + amountMinor <= totalMinor`), setting `restaurant_bills.status = 'partially_paid'` when `remaining > 0` and `'paid'` when `remaining == 0`.
* **Frontend:** Updated [PaymentRecordingComponent](file:///d:/Profit/frontend/src/app/features/orders/payment-recording.component.ts) to support partial/split tender entry (`Split 50%` / `Full` / custom rupee amount), recover split attempts safely, surface `extractApiErrorInfo(e)`, and updated `CheckoutComponent.completeOrder()` error reporting.

### 2.2 Automatic BOM Inventory Deduction (Menu ↔ Orders ↔ Inventory) *(Implemented)*
* **Architecture:**
  * Added [OrderBomConsumptionCalculator.cs](file:///d:/Profit/backend/src/HospitalityOS.Application/Inventory/OrderBomConsumptionCalculator.cs) and wired automatic BOM deduction into [BillingRepository.Settlement.cs](file:///d:/Profit/backend/src/HospitalityOS.Infrastructure/Persistence/BillingRepository.Settlement.cs) within the order-completion transaction (`idempotency_key` = `order_consumption:{orderId}:{itemId}`), matching variant-specific recipes before base recipes, converting units, clamping non-negative balances without blocking paid checkout, and locking balances in deterministic order.
  * **Menu Safety:** [MenuRepository.cs](file:///d:/Profit/backend/src/HospitalityOS.Infrastructure/Persistence/MenuRepository.cs) + [MenuService.cs](file:///d:/Profit/backend/src/HospitalityOS.Application/Services/MenuService.cs) return `409 Conflict` when deleting a menu item referenced by active recipes or historical orders (advising archive instead).
  * **Variant Recipe Selector:** Added optional variant recipe selector and multi-variant preservation in [inventory.component.ts](file:///d:/Profit/frontend/src/app/features/inventory/inventory.component.ts) & [inventory.component.html](file:///d:/Profit/frontend/src/app/features/inventory/inventory.component.html).

### 2.3 Live Operations Dashboard *(Implemented)* & Counter Channels
* Added [DashboardSummaryController.cs](file:///d:/Profit/backend/src/HospitalityOS.Api/Controllers/DashboardSummaryController.cs) + [DashboardSummaryRepository.cs](file:///d:/Profit/backend/src/HospitalityOS.Infrastructure/Persistence/DashboardSummaryRepository.cs) + updated [dashboard.component.ts](file:///d:/Profit/frontend/src/app/features/dashboard/dashboard.component.ts) showing real-time GST bill revenue, ticket count, avg ticket, floor occupancy, repeat guests, low pantry alerts, hourly revenue pace, tender mix, and live clickable tickets with outlet-scoped authorization.
* *Deferred next schema stage:* Counter `Takeaway` & `Delivery` (`order_type` + nullable `session_id` on staged `supabase/pending/order_foundation.sql` once `pending/` enters versioned cutover).

---

## Phase 3 — Integrated Payment Gateway & SaaS Subscriptions (Weeks 5–6)

*Follow the approved blueprint in [HospitalityOS_Payment_Service_Architecture.pdf](file:///d:/Profit/HospitalityOS_Payment_Service_Architecture.pdf) and repository readiness plan:*
1. **Direct Merchant Gateway Setup (`/setup/billing`):** `tenant_payment_accounts` (DataProtection XML persisted in Postgres), KYC readiness checklist, Razorpay credential verification probe, extensible `IPaymentGateway` port (`CashfreePaymentGateway` ready).
2. **Integrated Counter & QR Checkout:** Razorpay Order creation (`payment_intents`), Checkout JS modal verification, raw-body `FixedTimeEquals` webhook endpoint (`/api/webhooks/payments/{providerCode}`), and `PaymentReconciliationWorker`.
3. **Refunds (`PaymentsRefund`):** Partial & full refunds against captured gateway intents + reversal event in `restaurant_bill_events`.
4. **SaaS Subscriptions:** `subscription_plans`, `tenant_subscriptions`, 18% GST `subscription_invoices`, 7-day `past_due` grace window, and `SubscriptionGateFilter` backend enforcement.

---

## Phase 4 — Unified UI/UX System, Shared Components & Progressive Onboarding (Weeks 7–8)

### 4.1 Design System & Component Consolidation
* **Shared UI Primitives (`frontend/src/app/shared/ui/`):**
  * Expand beyond `PageStateComponent` into reusable `ModalDialogComponent`, `ConfirmDialogComponent`, `DrawerPanelComponent`, `ToastService`, `DataTableComponent`, `FilterBarComponent`, and `StatusBadgeComponent`.
* **Eliminate Inline Style Sprawl & Fix CSS Budgets:**
  * Extract large inline `styles:[...]` arrays out of `checkout.component.ts`, `payment-recording.component.ts`, `bill-receipt.component.ts`, `kitchen.component.ts`, and `onboarding.component.ts` into shared `desk.css` utilities + slim component stylesheets (eliminating `order-workspace.component.css` > `4.00 kB` and `628 kB` initial bundle budget warnings).
  * Remove dead `pos-demo.data.ts` (if demo playground is no longer needed) or isolate strictly under a `/demo` route.
* **Unify Floor & Order Views:**
  * Consolidate duplicated floor logic across `PosComponent`, `LiveTablesComponent`, and `WaiterFloorComponent` onto one shared configurable `FloorBoardComponent` (switching presentation by context/permissions: Quick Counter POS vs Full Dining Floor vs Waiter Pass).

### 4.2 Navigation & Guided Onboarding Redesign
* **Workflow-Grouped Sidebar (`RestaurantShellComponent`):**
  * **Service:** Overview, POS, Live Tables, Kitchen (KDS), Orders / Invoices
  * **Catalog & Stock:** Menu & Pricing, Pantry & Inventory, Purchasing *(Phase 5)*
  * **Customers & Growth:** Customers *(Phase 5)*, Reports *(Phase 5)*
  * **Administration:** Team & Access, Setup & Outlets
* **Guided Progressive Onboarding (`/setup/onboarding`):**
  * Wizard covering: Business Info → First Outlet → Tax & Billing Policy → Payment Preferences & Gateway → Menu & Categories → Tables → Team & Roles → Optional Inventory/BOM (clearly marked skippable without hard-locking POS behind non-essential steps).

---

## Phase 5 — ERP Expansion: Purchasing, Transfers, CRM Loyalty & Full Analytics (Weeks 9+)

1. **Purchasing & Inter-Outlet Stock Transfers:**
   * Tables: `purchase_orders`, `purchase_order_lines`, `goods_received_notes`, `stock_transfers`, `stock_transfer_lines`.
   * Connecting GRN approval → weighted-average cost update + `inventory_movements (grn_receipt)`.
2. **CRM & Customer Loyalty:**
   * Promote `restaurant_customers` into full Customer Directory (`/customers`) showing visit count, lifetime spend, last orders from `restaurant_bills`, loyalty points ledger (`loyalty_transactions`), and opt-in communication flags.
3. **Full Tenant & Outlet Reports Module (`/reports`):**
   * Item-wise & category-wise sales, CGST/SGST tax summary (GSTR-1 export), payment tender reconciliation, wastage/consumption variance, and outlet-vs-outlet consolidated P&L strictly honoring `reports:outlet_read` vs `reports:financial_read`.

---

## End-to-End Verification Scenarios (Required Before Each Phase Sign-off)

1. **Scenario A (Onboarding):** New Tenant Owner signs up → configures Restaurant + Outlet + DB Tax Policy → adds Menu + BOM + Tables + Cashier (scoped to Outlet A) → starts POS without touching config files.
2. **Scenario B (Complete Dine-In Order):** Cashier opens Table → adds customized Paneer Butter Masala → KOT dispatches & Kitchen serves → Cashier issues bill → collects Split payment (₹200 Cash + ₹325 UPI/Razorpay) → Order completes → Inventory automatically deducts Paneer/Butter/Cream → Dashboard & Sales report increment.
3. **Scenario C (Multi-Outlet Isolation):** Same employee assigned **Manager** on Outlet A and **Cashier** on Outlet B switches outlets in header → loses `menu:manage`/`inventory:manage` on Outlet B, blocked from Outlet A bills while scoped to Outlet B, and cannot cross-query Tenant 2.
4. **Scenario D (Payment Recovery):** Browser closes mid-Razorpay UPI flow → webhook `payment.captured` + `PaymentReconciliationWorker` capture exactly once without duplicating `restaurant_bill_payments`.
5. **Scenario E (Subscription Gate):** Tenant plan enters `past_due` → POS continues cleanly during 7-day grace → after expiry, operational mutations return `402/403` while `/setup/billing` stays accessible to renew.
