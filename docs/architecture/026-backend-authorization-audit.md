# Phase 6E.6a — endpoint metadata audit
Reviewed controller authorization attributes and middleware ordering at 9d4d1aafa9b63e2b698275c1e2694e8e840d9ae9. Static review only, not runtime verification.
| Controller group | Current boundary | Follow-up |
|---|---|---|
| Health | public | verify response contains no sensitive details |
| Auth/me, Tenants list | authenticated | verify identity and membership filtering |
| AdminRestaurants | authenticated access probe; platform admin for list/create/status/admin list | verify probe and platform admin service |
| Tenants/current | tenant policy | verify active membership |
| TenantMembers | members read/manage; explicit tenant policy added | transactional owner and actor protection |
| StaffOutletAssignments | tenant + members manage + owner check | assignment concurrency and schema |
| OutletContext | tenant + tenant read + assignment check | revocation and missing schema |
| DiningSetup, BillingPreview, InvoiceNumberPreview | tenant + tenant manage + outlet middleware | keep owner-only, verify repository scope |
| RestaurantSetup | legacy tenant read / owner write; scoped outlet owner | legacy fallback and mixed tenant/outlet fields |
| PaymentPreferences, ReceiptPreferences | tenant + tenant manage | tenant scope |
| MenuCategories, KitchenStations, MenuItems, Outlets | tenant + menu read/manage/toggle | legacy tenant-wide semantics; outlet-specific menu mutation and log access need scope review |
Middleware order: routing, CORS, authentication, tenant resolution, authorization, outlet resolution, controllers. TenantMemberHandler now explicitly requires authenticated identity; TenantMembersController explicitly declares tenant policy. No role grants changed. Do not infer data isolation from attributes. No runtime tests, builds, live RLS inspection or migrations performed.
Next: transactionally protect last owner and revalidate actor in member mutation transaction; review direct client grants and RPCs, then repository and endpoint integration tests. Existing pending migrations and role activation remain blocked.
