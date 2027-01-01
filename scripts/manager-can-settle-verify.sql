-- Step 3 of 3. Read only: run in the Supabase SQL editor after the manager billing update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('every manager can make bills, take payments and close bills', NOT EXISTS (SELECT 1 FROM public.tenant_roles
      WHERE role_key = 'manager' AND is_system
        AND NOT permission_keys @> ARRAY['billing:read','billing:checkout','payments:collect','billing:settle'])),
  ('new restaurants get it too', EXISTS (SELECT 1 FROM pg_trigger
      WHERE tgrelid = 'public.tenant_roles'::regclass AND tgname = 'seed_manager_settlement' AND tgenabled <> 'D')),
  ('waiters and kitchen staff did not get it', NOT EXISTS (SELECT 1 FROM public.tenant_roles
      WHERE role_key IN ('waiter','kitchen_staff') AND is_system
        AND permission_keys && ARRAY['billing:checkout','payments:collect','billing:settle']))
) AS checks(check_name, ok);
