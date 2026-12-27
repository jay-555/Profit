-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
BEGIN;

DO $$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
END;
$$;

INSERT INTO auth.users (id, email) VALUES
    ('20000000-0000-0000-0000-000000000a01', 'log-super@example.invalid'),
    ('20000000-0000-0000-0000-000000000a02', 'log-owner@example.invalid'),
    ('20000000-0000-0000-0000-000000000a03', 'log-waiter@example.invalid');
INSERT INTO public.profiles (id, email, full_name) VALUES
    ('20000000-0000-0000-0000-000000000a01', 'log-super@example.invalid', 'Sam Super'),
    ('20000000-0000-0000-0000-000000000a02', 'log-owner@example.invalid', 'Omar Owner'),
    ('20000000-0000-0000-0000-000000000a03', 'log-waiter@example.invalid', 'Asha Waiter')
ON CONFLICT (id) DO UPDATE SET full_name = excluded.full_name;
INSERT INTO public.platform_admins (user_id) VALUES ('20000000-0000-0000-0000-000000000a01');

-- The app names the Super Admin; a change made straight in the database has nobody to name.
SELECT set_config('app.actor', '20000000-0000-0000-0000-000000000a01', true);
INSERT INTO public.tenants (id, name, slug) VALUES ('10000000-0000-0000-0000-000000000a01', 'Log fixture', 'log-fixture');
UPDATE public.tenants SET is_active = false WHERE id = '10000000-0000-0000-0000-000000000a01';
UPDATE public.tenants SET name = 'Log fixture renamed' WHERE id = '10000000-0000-0000-0000-000000000a01';
SELECT set_config('app.actor', '', true);
UPDATE public.tenants SET is_active = true WHERE id = '10000000-0000-0000-0000-000000000a01';

INSERT INTO public.outlets (id, tenant_id, name) VALUES
    ('40000000-0000-0000-0000-000000000a01', '10000000-0000-0000-0000-000000000a01', 'Main');
INSERT INTO public.tenant_members (id, tenant_id, user_id, role) VALUES
    ('30000000-0000-0000-0000-000000000a02', '10000000-0000-0000-0000-000000000a01', '20000000-0000-0000-0000-000000000a02', 'owner'),
    ('30000000-0000-0000-0000-000000000a03', '10000000-0000-0000-0000-000000000a01', '20000000-0000-0000-0000-000000000a03', 'waiter');
INSERT INTO public.staff_outlet_assignments (tenant_id, member_id, outlet_id) VALUES
    ('10000000-0000-0000-0000-000000000a01', '30000000-0000-0000-0000-000000000a03', '40000000-0000-0000-0000-000000000a01');
INSERT INTO public.tenant_role_audit (tenant_id, actor_id, action, target, details) VALUES
    ('10000000-0000-0000-0000-000000000a01', '20000000-0000-0000-0000-000000000a02', 'member.updated',
        '30000000-0000-0000-0000-000000000a03', '{"previousRole": "waiter", "role": "cashier", "isActive": true}'),
    ('10000000-0000-0000-0000-000000000a01', '20000000-0000-0000-0000-000000000a01', 'platform.access_changed',
        'user:20000000-0000-0000-0000-000000000a02', '{"on": [], "off": ["menu:manage"], "reason": "Asked by phone"}'),
    ('10000000-0000-0000-0000-000000000a01', '20000000-0000-0000-0000-000000000a02', 'employee.invitation_delivery_claimed',
        '50000000-0000-0000-0000-000000000a01', '{}');
INSERT INTO hospitality_private.sign_in_event (tenant_id, member_id, kind, method, device, outlet_id) VALUES
    ('10000000-0000-0000-0000-000000000a01', '30000000-0000-0000-0000-000000000a03', 'wrong_pin', 'till', 'Front desk', '40000000-0000-0000-0000-000000000a01');

DO $$
DECLARE
    entry hospitality_private.audit_event;
    statement text;
BEGIN
    IF (SELECT array_agg(action || '/' || actor_kind || '/' || COALESCE(actor_name, '-') ORDER BY id) FROM hospitality_private.audit_event
        WHERE tenant_id = '10000000-0000-0000-0000-000000000a01' AND action LIKE 'restaurant.%')
       IS DISTINCT FROM ARRAY['restaurant.registered/platform/Sam Super', 'restaurant.disabled/platform/Sam Super', 'restaurant.enabled/database/-'] THEN
        RAISE EXCEPTION 'Restaurant changes were not recorded with who made them';
    END IF;

    SELECT * INTO STRICT entry FROM hospitality_private.audit_event
    WHERE tenant_id = '10000000-0000-0000-0000-000000000a01' AND action = 'member.updated';
    IF (entry.actor_name, entry.actor_role, entry.subject_name, entry.outlet_name, entry.details->>'previousRole')
       IS DISTINCT FROM ('Omar Owner', 'owner', 'Asha Waiter', 'Main', 'waiter') OR entry.imported THEN
        RAISE EXCEPTION 'A role change does not say who, to whom, where and from what';
    END IF;

    SELECT * INTO STRICT entry FROM hospitality_private.audit_event
    WHERE tenant_id = '10000000-0000-0000-0000-000000000a01' AND action = 'platform.access_changed';
    IF (entry.category, entry.actor_kind, entry.subject_name, entry.reason) IS DISTINCT FROM ('platform', 'platform', 'Omar Owner', 'Asked by phone') THEN
        RAISE EXCEPTION 'A Super Admin access change is not recorded as one';
    END IF;

    SELECT * INTO STRICT entry FROM hospitality_private.audit_event
    WHERE tenant_id = '10000000-0000-0000-0000-000000000a01' AND category = 'sign_in';
    IF (entry.action, entry.actor_name, entry.device, entry.outlet_name) IS DISTINCT FROM ('sign_in.wrong_pin', 'Asha Waiter', 'Front desk', 'Main') THEN
        RAISE EXCEPTION 'A sign-in event was not recorded';
    END IF;
    IF EXISTS (SELECT FROM hospitality_private.audit_event WHERE action LIKE 'employee.invitation_delivery_%') THEN
        RAISE EXCEPTION 'A delivery step was recorded as something a person did';
    END IF;

    -- Nothing changes or removes an entry, even as the table's owner and with ordinary triggers off.
    PERFORM set_config('session_replication_role', 'replica', true);
    FOREACH statement IN ARRAY ARRAY[
        'UPDATE hospitality_private.audit_event SET actor_name = ''Someone else''',
        'DELETE FROM hospitality_private.audit_event',
        'TRUNCATE hospitality_private.audit_event'] LOOP
        BEGIN
            EXECUTE statement;
            RAISE EXCEPTION 'Allowed: %', statement USING ERRCODE = 'P0004';
        EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
        END;
    END LOOP;
    PERFORM set_config('session_replication_role', 'origin', true);
    FOREACH statement IN ARRAY ARRAY[
        'UPDATE public.tenant_role_audit SET actor_id = target::uuid WHERE action = ''member.updated''',
        'UPDATE hospitality_private.sign_in_event SET device = ''Another'''] LOOP
        BEGIN
            EXECUTE statement;
            RAISE EXCEPTION 'Allowed: %', statement USING ERRCODE = 'P0004';
        EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
        END;
    END LOOP;

    -- Removing the person, their sign-ins and the restaurant leaves the entries, with the names as they were.
    DELETE FROM public.tenant_members WHERE id = '30000000-0000-0000-0000-000000000a03';
    IF (SELECT count(*) FROM hospitality_private.audit_event WHERE subject_name = 'Asha Waiter'
        AND tenant_id = '10000000-0000-0000-0000-000000000a01') <> 2 THEN
        RAISE EXCEPTION 'Entries went with the person they are about';
    END IF;

    IF EXISTS (SELECT FROM public.tenant_roles WHERE is_system AND ('audit:read' = ANY(permission_keys)) <> (role_key IN ('owner', 'admin'))) THEN
        RAISE EXCEPTION 'audit:read is not with exactly the owner and admin roles';
    END IF;
END;
$$;

-- App users have no way in, to read or to write.
SELECT set_config('request.jwt.claims', '{"sub":"20000000-0000-0000-0000-000000000a02"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE statement text;
BEGIN
    FOREACH statement IN ARRAY ARRAY[
        'SELECT count(*) FROM hospitality_private.audit_event',
        'INSERT INTO hospitality_private.audit_event (category, action, actor_kind) VALUES (''log'', ''log.viewed'', ''member'')',
        'SELECT hospitality_private.write_audit(''log'', ''log.viewed'', NULL, NULL, ''member'', NULL)'] LOOP
        BEGIN
            EXECUTE statement;
            RAISE EXCEPTION 'Allowed: %', statement USING ERRCODE = 'P0004';
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;
    END LOOP;
END;
$$;
RESET ROLE;

ROLLBACK;
