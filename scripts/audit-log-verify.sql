-- Step 3 of 3. Read only: run in the Supabase SQL editor after the activity log update.
-- Every row should say true in "ok".
SELECT * FROM (VALUES
  ('table exists', to_regclass('hospitality_private.audit_event') IS NOT NULL),
  ('row level security is on', (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('hospitality_private.audit_event'))),
  ('app users cannot touch it', NOT has_table_privilege('anon', 'hospitality_private.audit_event', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated', 'hospitality_private.audit_event', 'SELECT,INSERT,UPDATE,DELETE')),
  ('entries are locked, always', (SELECT count(*) = 2 AND bool_and(tgenabled = 'A') FROM pg_trigger
      WHERE tgrelid = to_regclass('hospitality_private.audit_event') AND tgname IN ('audit_event_is_append_only', 'audit_event_is_never_emptied'))),
  ('older histories are not rewritten', (SELECT count(*) = 2 FROM pg_trigger
      WHERE tgname IN ('role_audit_is_not_rewritten', 'sign_in_event_is_not_rewritten') AND tgenabled = 'O')),
  ('restaurant and Super Admin changes are watched', (SELECT count(*) = 2 FROM pg_trigger
      WHERE tgname = 'write_to_audit_log' AND tgenabled = 'O')),
  ('team changes were brought in', NOT EXISTS (SELECT 1 FROM public.tenant_role_audit a
      WHERE a.action NOT LIKE 'employee.invitation_delivery_%'
        AND NOT EXISTS (SELECT 1 FROM hospitality_private.audit_event e WHERE e.source = 'team:' || a.id))),
  ('sign-ins were brought in', NOT EXISTS (SELECT 1 FROM hospitality_private.sign_in_event s
      WHERE NOT EXISTS (SELECT 1 FROM hospitality_private.audit_event e WHERE e.source = 'sign_in:' || s.id))),
  ('customer data events are copied, if that update is in', to_regclass('public.customer_data_events') IS NULL OR EXISTS (
      SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.customer_data_events') AND tgname = 'copy_to_audit_log')),
  ('owners and admins can open it', NOT EXISTS (SELECT 1 FROM public.tenant_roles
      WHERE is_system AND role_key IN ('owner', 'admin') AND NOT 'audit:read' = ANY(permission_keys)))
) AS checks(check_name, ok);
