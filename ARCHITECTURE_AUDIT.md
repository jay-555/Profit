# HospitalityOS — Complete Codebase Architecture Audit

**Branch Audited:** `fix-all-things` (based on `dev` @ `e6afac4`)  
**Audit Date:** 2026-12-11  
**Stack Verified:** Angular 19 (Standalone + Signals) · ASP.NET Core 8 Web API (Modular Monolith) · Raw Npgsql SQL (`IDbConnectionFactory`) · PostgreSQL / Supabase (RLS + Migration Journal) · SignalR (`/hubs/live-tables`)

---

## 1. Executive Summary & Architectural Reality

HospitalityOS already has an unusually disciplined transactional core in places (idempotent `operation_id` + SHA-256 `request_hash` checks in Orders/Billing, `SELECT ... FOR UPDATE` + advisory outlet locks, composite `(tenant_id, outlet_id, ...)` foreign keys, immutable ledger triggers in Inventory, and structured `ProblemDetails` error handling).  

However, because modules were built iteratively behind feature flags and staged SQL folders, the platform currently behaves like **disconnected verticals** rather than one unified Restaurant Operating System:

1. **Database Split Brain (`supabase/migrations/` vs `supabase/pending/`):** Only 14 versioned migrations live in `supabase/migrations/`, while 14 core operational SQL files (Live Dining, Orders, KOT, Billing, Payment Recording, Customers, Staff Invitations) remain unpromoted in `supabase/pending/`.
2. **Broken Module Connections:**
   * **Orders/Billing ↔ Inventory (Disconnected):** Dish BOM recipes (`menu_item_recipes`) exist in Inventory, but confirming or completing an order never deducts ingredients or writes `inventory_movements`.
   * **Setup UI ↔ Billing Engine (Disconnected):** Outlet tax rates, categories, and receipt seller legal blocks are read from `IConfiguration` (`Billing:Policies:{TenantId}:{OutletId}`) instead of the database tables edited by Restaurant Admins in Setup.
   * **Dashboard & Reports (Placeholder Only):** `DashboardComponent` displays static `—` placeholders with zero backend analytics endpoints; `ReportsFinancialRead` / `ReportsOutletRead` remain unused.
   * **RBAC Role Assignment vs Outlet Assignment (Flat Role Model):** Staff can be assigned to multiple outlets (`staff_outlet_assignments`), but `role_id` lives on `tenant_members`, preventing a user from acting as **Manager in Outlet A** and **Cashier in Outlet B**.
3. **Active Runtime Bugs Found During Inspection:**
   * `InventoryController` omitted `AllowAssigned = true` on `[RequireOutlet]` (blocking assigned non-owners with `403`) and passed unpopulated `_outletContext.OutletId` on `CreateItem` *(fixed in Phase 0)*.
   * `20261210000002_restaurant_staff_roles.sql` seeds `'manager'` without `billing:checkout` or `payments:collect` (explicitly enforced by `RestaurantRoleAuthorizationTests` & `RestaurantRoleTemplatesTests` for separation of duties between Manager and Cashier).
   * `PaymentCalculator.cs`, `BillingRepository.Payments.cs`, and `PaymentRecordingComponent` block partial/split payments despite `partially_paid` existing in schema, receipts, and history UI.
   * `BillingPreviewController.cs` dereferences `tenantContext.TenantId!.Value` without a null guard, and `OutletsController` uses `Permissions.MenuManage` for physical outlet CRUD.
   * `InventoryRepository.ApplyInboundMovementAsync` inserts a balance row before checking `idempotency_key` and skips `CommitAsync` on replay.

---

## 2. Complete Existing Module Inventory

| Module | Backend Assets (API / App / Infra) | Database Tables / Status | Frontend Assets | Current Maturity |
| :--- | :--- | :--- | :--- | :--- |
| **Auth & Identity** | `AuthController`, `CurrentUserService`, `SupabaseAuthAdminClient`, `ApiExceptionHandler` | `auth.users`, `public.user_profiles` (`migrations/20261203000001`) | `auth/`, `authGuard`, `guestGuard`, `authInterceptor`, `errorInterceptor` | **Production-ready core** |
| **Super Admin** | `AdminRestaurantsController`, `PlatformAdminService`, `PlatformAdminRepository` | `public.platform_admins`, `tenants` (`20261204000001`) | `super-admin/*`, `admin-restaurants` | **Basic fleet CRUD** (No plans/subscriptions/billing limits) |
| **Multi-Tenant & Setup** | `TenantsController`, `OutletContextController`, `OutletsController`, `RestaurantSetupController`, `DiningSetupController`, `PaymentPreferencesController`, `ReceiptPreferencesController` | `tenants`, `outlets`, `outlet_hours`, `outlet_closures`, `dining_areas`, `dining_tables` (`migrations/`) | `setup/*`, `settings/`, `OutletSelectionService` | **Working**, outlet-level setup handler bug, missing inventory/staff readiness checks |
| **RBAC & Team** | `TenantMembersController`, `TenantRolesController`, `StaffOutletAssignmentsController`, `EmployeeInvitationsController`, `StaffInvitationAcceptanceController`, `EmployeeDetailsController` | `tenant_members`, `tenant_roles`, `tenant_permission_overrides`, `staff_outlet_assignments` (`migrations/`), `staff_invitations` (`pending/`) | `members/*`, `employee-acceptance`, `PermissionService`, `desk-access.ts` | **Strong tenant RBAC**, missing outlet-scoped role assignment & `manager` checkout perms |
| **Menu Management** | `MenuCategoriesController`, `MenuItemsController`, `KitchenStationsController`, `OutletVariantPricingController`, `OutletModifierPricingController`, `MenuService`, `MenuRepository` | `kitchen_stations`, `menu_categories`, `menu_items`, `menu_item_variants`, `modifier_groups`, `modifier_options`, `outlet_menu_items`, `menu_availability_logs` (`migrations/`); `outlet_*_overrides` (`pending/`) | `menu/*`, `MenuStore`, `OutletPricingComponent` | **Rich catalog**, disconnected from Inventory & guarded behind inconsistent flags/permissions |
| **Inventory (Pantry)** | `InventoryController`, `InventoryService`, `InventoryRepository` | `inventory_suppliers`, `inventory_items`, `outlet_inventory_balances`, `inventory_movements`, `menu_item_recipes` (`migrations/20261208000001`) | `inventory/*`, `InventoryStore` | **Good ledger & BOM base**, blocked for non-owner staff, disconnected from orders, no PO/transfers |
| **Live Dining & Floor** | `LiveTablesController`, `LiveTablesHub`, `LiveDiningRepository` | `live_dining_tables`, `dining_sessions`, `dining_session_table_assignments`, `restaurant_customers`, `dining_session_customers` (`pending/`) | `live-tables/*`, `waiter/*`, `pos/*`, `LiveTablesRealtimeService` | **Working real-time floor**, fragmented across 3 UIs (`LiveTables`, `POS`, `Waiter`) |
| **POS, Orders & KOT** | `OrdersController`, `KotController`, `OrderRepository.*`, `KotRepository.*` | `restaurant_orders`, `restaurant_order_items`, `restaurant_order_item_modifiers`, `restaurant_order_events`, `restaurant_kot_*` (`pending/`) | `pos/*`, `orders/*`, `kitchen/*`, `OrderWorkspaceStore` | **Transactional dine-in**, no Takeaway/Delivery, Waiter route locked off (`WAITER_WORKSPACE_READY=false`) |
| **Billing & Payments** | `CheckoutBillingController`, `BillPaymentsController`, `BillReceiptController`, `OrderSettlementController`, `BillingPreviewController`, `InvoiceNumberPreviewController`, `BillingRepository.*` | `restaurant_bills`, `restaurant_bill_lines`, `restaurant_bill_tax_components`, `restaurant_bill_payments`, `restaurant_bill_events`, `restaurant_bill_sequences` (`pending/`) | `orders/checkout`, `orders/payment-recording`, `orders/bill-receipt`, `billing/invoice-history`, `billing/invoice-detail` | **Manual counter capture only**, partial payments blocked, no Payment Gateway / Subscriptions |
| **CRM & Reports** | `LiveDiningRepository.Customers` (phone lookup + link to session) | `restaurant_customers`, `dining_session_customers` (`pending/`) | `DiningCustomerComponent`, `DashboardComponent` | **Stub / Minimal** (`Dashboard` KPIs all static `—`; no sales/tax/inventory reports) |

---

## 3. Audit Findings Across the 15 Dimensions

### 3.1 Duplicate Code & Fragmented Implementations
1. **3 Separate Floor Entry UIs for the Same Backend API:**
   * `LiveTablesComponent` (`/live-tables`), `PosComponent` (`/pos`), and `WaiterFloorComponent` (`/waiter`) all consume `LiveTablesService` (`dining_tables` + `dining_sessions`), each with different layouts, action flows, and CSS.
   * `OrderWorkspaceComponent` serves `/orders/session/:id`, `/pos/session/:id` (`pos: true`), and `/waiter/session/:id` (`pos: false`), creating complex conditional UI templates (`@if(isPos)`).
2. **Duplicated Validation & Error-Handling Wrappers:**
   * Controllers do inconsistent error handling: `ApiExceptionHandler` handles exceptions centrally, **yet** `InventoryController.GuardAsync`, `EmployeeInvitationsController`, `StaffInvitationAcceptanceController`, `OrdersController`, `KotController`, and `CheckoutBillingController` each hand-roll `try/catch` blocks mapping `PostgresException` and domain results differently (some returning `Title + ErrorCode`, others only `detail`).
   * Frontend components (`PaymentRecordingComponent.refresh/submit`, `CheckoutComponent.completeOrder`, `InvoiceHistoryComponent.load`) swallow HTTP `ProblemDetails` and emit hardcoded strings instead of calling `extractApiErrorInfo(e)` consistently.
3. **Two Separate `PaymentPreferences` Records:**
   * `HospitalityOS.Application.Abstractions.Tenancy.PaymentPreferences` (`Services/PaymentPreferencesService`) vs. `HospitalityOS.Application.Billing.PaymentPreferences` (`Billing/PaymentCalculator.cs`), querying the exact same four boolean columns on `public.tenants`.
4. **Dead / Synthetic Demo Artifacts in Production App:**
   * `frontend/src/app/features/pos/pos-demo.data.ts` (+ `.spec.ts`) and stale demo `.pos-*` classes live inside `src/app/features/pos/` alongside real workspace code, alongside root `demo/` and `design-sample/` folders.

### 3.2 Naming & Domain Modeling Inconsistencies
1. **Hotel Legacy Permissions Still Active on Restaurant Tenants:** `Permissions.cs` and `20261207063200_tenant_role_permissions.sql` still seed `properties:read/manage`, `bookings:read/manage`, `guests:read/manage` into `owner`/`admin`/`staff`/`viewer`. Notice `guests:manage` is reused for dining customer phone onboarding (`LiveDiningRepository.Customers.cs`), mixing hotel terminology with restaurant CRM.
2. **Staged Roles vs Active Roles:** `AppRoles` defines active `owner | admin | staff | viewer`, while `20261210000002_restaurant_staff_roles.sql` already seeded `manager | cashier | waiter | kitchen_staff | accountant` in PostgreSQL, yet `AppRoles.All` in C# and `AppRole` in `rbac.models.ts` still mark those 5 roles as `Reserved` / non-assignable through standard `TenantMembers` checks unless reading directly from `tenant_roles`.
3. **Inconsistent Route Naming:** `MenuItemsController` defines dual routes `[Route("api/tenants/current/menu/items")]` and `[Route("api/menu/items")]`, whereas newer controllers use `/api/tenants/current/...` exclusively.

### 3.3 Tightly Coupled Modules & Missing Connections
1. **Billing Tax Policy Hardcoded in Configuration:** `BillingRepository.cs` (`Billing:Policies:{TenantId}:{OutletId}`) and `BillingRepository.Receipt.cs` (`Receipt` config section) read `Approved`, tax categories, GST treatment (`CGST/SGST` rates), seller legal name, GSTIN, and invoice series from `IConfiguration` (`appsettings`), **completely bypassing** `outlets.gst_number`, `outlets.gst_scheme`, `outlets.tax_mode`, `outlets.invoice_prefix`, and `tenants.legal_name` edited by admins in `/setup/general` and `/setup/outlets`.
2. **Zero Inventory Consumption on Order Completion:** `OrderRepository.Confirmation.cs`, `KotRepository.Lifecycle.cs`, and `BillingRepository.Settlement.cs` have zero dependency on `IInventoryRepository` / `IInventoryService`. Even when an item has an active BOM in `menu_item_recipes` and the order reaches `completed`, ingredient stock never decreases.
3. **Menu Changes Don't Protect or Sync Recipes:** `MenuService` / `MenuRepository` can archive or change item/variant availability without notifying or reconciling linked `menu_item_recipes`.

### 3.4 Missing Features / Disconnected Operational Flows
* **POS Channels:** `pos.component.html` shows `Takeaway` and `Delivery` buttons permanently `disabled`.
* **Inventory Gaps:** No Purchase Orders (POs), Goods Received Notes (GRN invoice matching), inter-outlet stock transfers, batch/expiry tracking, or UI variant selector on `Dish Recipes (BOM)`.
* **Billing / Payments Gaps:** No online payment gateway integration (Razorpay/Cashfree), no split/partial tenders (`PaymentCalculator` rejects `paidMinor != 0`), no refund endpoints (`PaymentsRefund` unused), and no SaaS subscription plans / feature gating (`tenants.is_active` only).
* **Analytics & CRM Gaps:** Zero sales, tax, item-wise, wastage, or employee reports; CRM holds phone + name on dining sessions only with no visit history, loyalty points, or offers UI.

### 3.5 Security, Authorization & Validation Bugs (Verified)
1. **BUG — `InventoryController` Outlet Access:** `GetStock`, `UpdatePar`, `Restock`, `Adjust`, `GetMovements` decorate `[RequireOutlet]` without `AllowAssigned = true`, causing `OutletResolutionMiddleware` to reject assigned Managers/Staff with `403`. Meanwhile, `CreateItem` reads `_outletContext.OutletId` without `[RequireOutlet]`, so `_outletContext.OutletId` is always `null`!
2. **Intentional Manager vs Cashier Separation (`RestaurantRoleAuthorizationTests`):** `20261210000002_restaurant_staff_roles.sql` and `RolePermissions` intentionally grant `billing:checkout` and `payments:collect` to `cashier` and `owner` while withholding them from `manager` by default (custom per-member overrides handle single-manager shops).
3. **Verified Note on `RestaurantSetupController`:** `GetOutlet`/`SaveOutlet` delegates to `RestaurantSetupRepository`, which reads `IOutletContext.OutletId` internally; however `[RequireOutlet]` on those endpoints omits `AllowAssigned = true`, restricting outlet setup reads/writes to Owners only.
4. **BUG — `BillingPreviewController` Missing `TenantId` Null Guard:** Calls `tenantContext.TenantId!.Value` directly instead of safely checking `is not Guid tenantId`.
5. **BUG — `OutletsController` Permission Mismatch:** Uses `Permissions.MenuRead` / `Permissions.MenuManage` (`[RequirePermission(Permissions.MenuManage)]`) to create/update physical **Outlets**, instead of `Permissions.TenantManage` / `Permissions.PropertiesManage`.
6. **Nullable Compiler Warnings:** `OutletResolutionMiddleware.cs:36` and `OutletContextController.cs:30` emit `CS8620` (`string?[]` vs `string[]`).

### 3.6 UI/UX & Frontend Architecture Issues
1. **Mixed Component Architecture & Styling:** `desk.css` defines shared tokens and `.book-*` / `.desk-*` / `.ops-*` primitives, **but** individual components (`checkout.component.ts`, `payment-recording.component.ts`, `bill-receipt.component.ts`, `kitchen.component.ts`, `onboarding.component.ts`, `order-workspace.component.css`) embed large inline `styles:[...]` arrays with inconsistent paddings, raw hex colors alongside CSS vars, and repeated mobile `@media` rules.
2. **Build Budget Breaches:** Running `ng build` emits 2 budget warnings: initial bundle `628.12 kB` (limit `600.00 kB`) and `order-workspace.component.css` `5.33 kB` (limit `4.00 kB`).
3. **Inconsistent Reusable Primitives:** `PageStateComponent` (`app-page-state`) exists for loading/error/empty states, yet is only used in `LiveTables` and `Menu` while `Kitchen`, `Inventory`, `Billing/Invoices`, `Members`, and `POS` hand-code raw paragraphs and retry buttons. No shared Toast notification system, Confirmation Dialog component, or Modal/Drawer wrapper exists.
4. **Navigation Fragmentation:** Sidebar splits operational entry across `Dashboard` (empty placeholders), `POS`, `Invoices`, `Live Tables`, `Kitchen`, `Menu`, `Pantry`, `Setup`, `Roles & Permissions`, and `Team` without grouping by workflow (`Service`, `Kitchen`, `Catalog & Stock`, `Customers & Reports`, `Admin`).
5. **Progressive Onboarding Incomplete:** `OnboardingComponent` checks 5 steps (Profile, Outlet, Tables, Menu, Payment Flags) and omits **GST/Tax readiness**, **Kitchen Stations**, **Inventory/BOM**, and **Staff & Roles** — while forcing a hard `setupRequiredGuard` lock on operational routes before core steps pass (`setup.guard.ts`).

---

## 4. Multi-Tenant Architecture Assessment

### What Works Well
* **Server-Derived Tenant & Outlet Binding:** `TenantResolutionMiddleware` resolves `ITenantContext` from `public.tenant_members` + active `tenants` using JWT `sub` (`ICurrentUserService.UserId`), never trusting request body `tenantId`.
* **Transactional Re-Authorization & Advisory Locks:** Critical repositories (`LiveDiningRepository`, `OrderRepository`, `KotRepository`, `BillingRepository`, `TenantMembershipRepository`) execute `LiveDiningRepository.Authorize(..., FOR SHARE OF t,o,m)` and `pg_advisory_xact_lock` inside SQL transactions.
* **PostgreSQL Composite FKs & Strict RLS:** Child tables reference `(tenant_id, outlet_id, ...)` composite keys and revoke `anon`/`authenticated` PostgREST access on transactional/admin tables (`staff_outlet_assignments`, `restaurant_orders`, `restaurant_bills`, `tenant_roles`).

### Critical Multi-Tenancy Gaps to Fix
1. **No Per-Outlet Role Scoping:** Today, `tenant_members.role_id` applies tenant-wide, and `staff_outlet_assignments` only stores `(member_id, outlet_id)`. Supporting **"Manager in Outlet A, Cashier in Outlet B"** requires moving or adding optional `role_id` (plus `override_permissions`) on `staff_outlet_assignments` and passing `outlet_id` into `hospitality_private.effective_permissions(member_id, outlet_id)`.
2. **Direct DB Setup vs Config Policies:** Moving outlet tax/receipt config out of `appsettings` (`Billing:Policies:{TenantId}:{OutletId}`) into tenant/outlet PostgreSQL tables eliminates cross-environment config drift and lets new SaaS tenants self-onboard without developer `appsettings` edits.
3. **Tenant Subscription Plan & Limit Enforcement:** `tenants` currently has only a binary `is_active` flag. There are no `subscription_plans`, `tenant_subscriptions`, outlet-count quotas, or backend `SubscriptionGateFilter` checks.
4. **Consolidated vs Outlet-Scoped Reporting:** No backend aggregate queries exist with `outlet_id` RBAC filtering (`reports:outlet_read` vs tenant-wide `reports:financial_read`).
