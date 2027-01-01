# Phase 6C.5a — stabilization gate
Billing selector and reload refuse to destroy receipt editor while dirty or busy. No global selector until isolation verified.
## Database preflight (read-only; run on development database)
```sql
SELECT t.id, t.outlet_id, a.outlet_id AS area_outlet_id
FROM public.dining_tables t JOIN public.dining_areas a ON a.id=t.area_id
WHERE t.outlet_id <> a.outlet_id;
SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies WHERE schemaname='public' AND tablename IN ('dining_tables','dining_areas','outlets');
```
Existing independent foreign keys permit mismatched area/outlet pairs. Proposed migration after preflight and local validation: unique constraint on dining_areas(id,outlet_id), composite FK dining_tables(area_id,outlet_id) referencing that pair ON DELETE CASCADE. Do not silently repair mismatches. Existing RLS permits tenant-member reads, not outlet assignments; review actual grants before changing policies in coordination with 6D. No migration applied or generated in this PR: CLI and verified development database unavailable.
## Release gate
Run frontend/backend builds and scenario suites; test dirty receipt switch and save in progress; test two outlets with same table label, cross-outlet area/table IDs, invalid/duplicate headers, foreign tenant and inactive outlet; verify initial onboarding and legacy setup writes; verify GST and invoice previews against selected outlet; inspect direct Data API grants and RLS. Legacy primary-outlet fallback remains for onboarding and must be retired only after callers are migrated. No claim of completed database isolation. Global selection deferred.
