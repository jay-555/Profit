# HospitalityOS — Module Relationship & Dependency Map

**Audit Date:** 2026-12-11  
**Purpose:** Document how Platform, Tenant, Outlet, RBAC, Menu, Inventory, POS/Orders, KOT, Billing/Payments, CRM, and Analytics connect **today** versus the **target unified architecture**.

---

## 1. Organizational & Security Hierarchy (Target vs Current)

```mermaid
flowchart TD
    Platform["Platform Control Plane (Super Admin)<br/>platform_admins · Tenants · Plans [Planned]"]
    Tenant["Tenant / Restaurant Business<br/>tenants (legal_name, pan, payment flags, subscription [Planned])"]
    OutletA["Outlet A (e.g. Jaipur Branch)<br/>outlets (gst_number, gst_scheme, tax_mode, hours)"]
    OutletB["Outlet B (e.g. Delhi Branch)<br/>outlets (independent stock, tables, orders, invoices)"]

    RoleTenant["CURRENT: tenant_members.role_id<br/>+ tenant_permission_overrides (Tenant-Wide Role)"]
    OutletAssign["CURRENT: staff_outlet_assignments<br/>(member_id, outlet_id) — Boolean Access Only"]
    TargetRole["TARGET: staff_outlet_assignments.role_id<br/>(Outlet A = Manager | Outlet B = Cashier)"]

    Platform --> Tenant
    Tenant --> OutletA
    Tenant --> OutletB
    Tenant --> RoleTenant
    RoleTenant --> OutletAssign
    OutletAssign -. "Phase 1 Upgrade" .-> TargetRole
    OutletA --> OpsA["Floor · POS · Orders · KOT · Bills · Stock"]
    OutletB --> OpsB["Floor · POS · Orders · KOT · Bills · Stock"]
```

---

## 2. Current Module Dependency Map (Verified State & Broken Links)

```mermaid
flowchart LR
    subgraph Auth["Identity & Access"]
        JWT["Supabase Auth JWT"]
        TRM["TenantResolutionMiddleware<br/>(X-Tenant-Id)"]
        ORM["OutletResolutionMiddleware<br/>(X-Outlet-Id + AllowAssigned)"]
        RBAC["hospitality_private.effective_permissions"]
    end

    subgraph Setup["Setup & Config"]
        TenantSetup["General Setup<br/>(tenants + outlets)"]
        PayPrefs["PaymentPreferences<br/>(4 booleans on tenants)"]
        AppCfg["IConfiguration appsettings<br/>Billing:Policies:{T}:{O}"]
    end

    subgraph Catalog["Menu & Inventory"]
        Menu["Menu Catalog<br/>categories, items, variants, modifiers"]
        OutMenu["Outlet Overrides<br/>outlet_menu_items + pending overrides"]
        Inv["Inventory / Pantry<br/>suppliers, items, balances, ledger"]
        BOM["Dish Recipes (BOM)<br/>menu_item_recipes"]
    end

    subgraph Ops["Dining, POS & Kitchen"]
        Tables["Dining Setup & Live Tables<br/>sessions + table assignments"]
        Orders["Orders<br/>restaurant_orders + items + events"]
        KOT["KOT Dispatch & KDS<br/>kot_tickets + kitchen_stations"]
    end

    subgraph Fin["Billing, CRM & Reports"]
        Bill["Billing & Receipts<br/>restaurant_bills + bill_payments"]
        Sett["Order Settlement<br/>status -> completed"]
        CRM["Dining Customers<br/>phone + display_name per session"]
        Dash["Dashboard / Reports<br/>Static placeholders only"]
    end

    JWT --> TRM --> ORM --> RBAC

    Menu --> OutMenu
    Menu --> Orders
    OutMenu --> Orders
    Menu --> BOM
    Inv --> BOM

    Tables --> CRM
    Tables --> Orders
    Orders --> KOT
    KOT --> Bill
    PayPrefs --> Bill
    AppCfg ==>|"DISCONNECTED FROM SETUP UI"| Bill
    Bill --> Sett

    Sett -. "MISSING: Auto BOM Stock Deduction" .-> Inv
    Bill -. "MISSING: Live KPIs & Sales Reports" .-> Dash
    CRM -. "MISSING: Order/Loyalty History" .-> Bill
    Menu -. "MISSING: Cascade/Sync Protection" .-> BOM
```

**Key Disconnections Highlighted:**
1. **Solid Redundant Config Edge (`AppCfg ==> Bill`):** `BillingRepository` requires manual `appsettings` entries (`Billing:Policies:{TenantId}:{OutletId}:Approved = true`) instead of reading tax and seller rules saved in `outlets` / `tenants` via Setup UI.
2. **Missing Operational Edges (`Sett -.-> Inv`):** Completing or serving an order never deducts `menu_item_recipes` quantities into `inventory_movements`.
3. **Missing Analytical Edges (`Bill -.-> Dash`):** No query path aggregates settled `restaurant_bills`, `restaurant_bill_payments`, or `inventory_movements` into `DashboardComponent` or reporting screens.
4. **Missing Security Boundary on Inventory (`InventoryController`):** Inventory endpoints pass `_outletContext` without `AllowAssigned = true` (or without `[RequireOutlet]` on `CreateItem`), severing non-owner Outlet Managers from Pantry operations.

---

## 3. Target Connected Data & Lifecycle Flow (Order to Ledger to Reports)

```mermaid
sequenceDiagram
    actor Staff as Waiter / Cashier / Manager
    participant Floor as Live Floor & Tables
    participant Menu as Menu & Outlet Pricing
    participant Order as Order Engine
    participant KOT as Kitchen Stations (KOT)
    participant Bill as Billing & Payment Gateway
    participant Inv as Inventory Ledger (BOM)
    participant Rpt as CRM & Reports

    Staff->>Floor: Open Table (Dine-in) or Start Takeaway/Delivery
    Staff->>Menu: Browse active items + outlet prices + variants/modifiers
    Order->>Menu: Lock snapshot prices & tax_category on draft -> confirm
    Order->>KOT: Route items by kitchen_station_id
    KOT->>KOT: Queued -> Preparing -> Ready -> Served
    Order->>Bill: Preview & Issue Bill (server reads DB tax/outlet config)
    Bill->>Bill: Collect Cash / EDC / Online Razorpay (supports split/partial)
    Bill->>Order: Mark Bill Paid -> Complete Order
    Order->>Inv: Idempotent BOM Deduction (order_item -> menu_item_recipes -> inventory_movements)
    Inv-->>Rpt: Update stock valuation & low-stock alerts
    Bill-->>Rpt: Feed Sales, Tax (CGST/SGST), Tender & Customer Visit History
    Floor->>Floor: Release / Cleaning -> Available when session closes
```

---

## 4. Database Relationship & Migration Promotion Map

### Staged Tables (`supabase/pending/`) Requiring Controlled Promotion to `supabase/migrations/`
Before unified workflows, Inventory deduction triggers, or Gateway payments can run reliably in all environments, staged schemas must be consolidated in dependency order:

| Sequence Group | Pending File(s) | Dependencies | Target Consumers |
| :--- | :--- | :--- | :--- |
| **1. Floor & Outlet Integrity** | `dining_outlet_integrity.sql`, `live_dining_foundation.sql`, `dining_session_table_assignments.sql`, `dining_assignment_cutover.sql` | `20261205000004_dining_tables`, `20261207063200` | `LiveTablesController`, `PosComponent`, `WaiterFloor` |
| **2. Catalog Outlet Overrides & CRM** | `outlet_variant_overrides.sql`, `outlet_modifier_overrides.sql`, `dining_customers.sql` | `20261205000003_menu_management_v1`, Group 1 | `OutletVariantPricingController`, `OrderRepository`, `DiningCustomerComponent` |
| **3. Invitations & Staff Sync** | `staff_invitations.sql`, `restaurant_role_integration.sql`, `staff_outlet_assignments.sql` (verify idempotency vs `20261207063200`) | `20261207063200_tenant_role_permissions`, `20261210000002` | `EmployeeInvitationsController`, `StaffInvitationAcceptanceController` |
| **4. Orders, KOT & Billing** | `order_foundation.sql`, `kot_foundation.sql`, `billing_foundation.sql`, `payment_recording_foundation.sql` | Group 1 & Group 2 | `OrdersController`, `KotController`, `CheckoutBillingController`, `BillPaymentsController`, `OrderSettlementController` |

### Single Source of Truth Matrix (After Unification)

| Business Concept | Single Authoritative Owner | Downstream Readers (No Duplicate Copies) |
| :--- | :--- | :--- |
| **Products, Variants, Modifiers, Tax Category** | `menu_items`, `menu_item_variants`, `modifier_*` | Order Line Snapshots, BOM Recipes, Sales Analytics |
| **Outlet Prices & 86 Availability** | `outlet_menu_items`, `outlet_variant_overrides`, `outlet_modifier_overrides` | POS Menu Grid, Order Validation, Inventory Out-of-Stock 86ing |
| **Tax Policy & Seller Identity** | `outlets` + `tenants` + Tax Category Config Table *(replacing `appsettings` `Billing:Policies`)* | `BillingPreview`, `CheckoutBilling`, `BillReceipt` |
| **Outlet Authority & Role Scope** | `staff_outlet_assignments` (`role_id`) + `tenant_roles` + `tenant_permission_overrides` | `OutletResolutionMiddleware`, `PermissionHandler`, Angular Navigation |
| **Order Totals & Bill Status** | `restaurant_bills` + `restaurant_bill_payments` + Gateway `payment_intents` | `OrderSettlement`, `InvoiceHistory`, `Dashboard`, Tax Reports |
| **Ingredient Stock & Cost** | `inventory_movements` (append-only) → `outlet_inventory_balances` | Pantry UI, BOM Order Deduction, Purchase GRN, Profitability Reports |
