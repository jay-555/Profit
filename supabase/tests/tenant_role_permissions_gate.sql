BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('20000000-0000-0000-0000-000000000990', 'rbac-owner@example.invalid'),
    ('20000000-0000-0000-0000-000000000991', 'rbac-staff@example.invalid');
INSERT INTO public.tenants (id, name, slug) VALUES
    ('10000000-0000-0000-0000-000000000990', 'RBAC fixture', 'rbac-fixture'),
    ('10000000-0000-0000-0000-000000000991', 'Other RBAC fixture', 'rbac-other');
INSERT INTO public.tenant_roles (tenant_id, role_key, label, permission_keys) VALUES
    ('10000000-0000-0000-0000-000000000990', 'floor_staff', 'Floor Staff', ARRAY['tables:manage','menu:manage']);
INSERT INTO public.tenant_members (id, tenant_id, user_id, role) VALUES
    ('30000000-0000-0000-0000-000000000990', '10000000-0000-0000-0000-000000000990', '20000000-0000-0000-0000-000000000990', 'owner'),
    ('30000000-0000-0000-0000-000000000991', '10000000-0000-0000-0000-000000000990', '20000000-0000-0000-0000-000000000991', 'floor_staff');

DO $$
DECLARE
    member uuid := '30000000-0000-0000-0000-000000000991';
    grants text[];
BEGIN
    IF NOT hospitality_private.effective_permissions('30000000-0000-0000-0000-000000000990') @> ARRAY['billing:checkout','payments:collect'] THEN RAISE EXCEPTION 'New owner lacks financial permissions'; END IF;
    grants := hospitality_private.effective_permissions(member);
    IF grants && ARRAY['billing:checkout','payments:collect'] THEN RAISE EXCEPTION 'Unexpected financial permissions'; END IF;
    IF NOT grants @> ARRAY['tables:manage','tables:read','menu:manage','menu:read'] OR 'tenant:manage' = ANY(grants) THEN
        RAISE EXCEPTION 'Custom role grants or read implications are incorrect';
    END IF;

    INSERT INTO public.tenant_permission_overrides (member_id, permission_key, allowed, expires_at)
    VALUES (member, 'tables:read', false, NULL),
           (member, 'menu:manage', false, NULL),
           (member, 'roles:manage', true, statement_timestamp() - interval '1 second');
    grants := hospitality_private.effective_permissions(member);
    IF grants && ARRAY['tables:read','menu:manage','menu:read','roles:manage'] OR NOT 'tables:manage' = ANY(grants) THEN
        RAISE EXCEPTION 'Block precedence or expiry is incorrect';
    END IF;

    BEGIN
        UPDATE public.tenant_members
        SET tenant_id = '10000000-0000-0000-0000-000000000991'
        WHERE id = member;
        RAISE EXCEPTION 'Cross-tenant assignment was accepted';
    EXCEPTION WHEN no_data_found THEN NULL;
    END;

    BEGIN
        DELETE FROM public.tenant_roles
        WHERE tenant_id = '10000000-0000-0000-0000-000000000990' AND role_key = 'floor_staff';
        RAISE EXCEPTION 'An assigned role was deleted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    IF has_table_privilege('authenticated', 'public.tenant_members', 'INSERT,UPDATE,DELETE')
       OR has_table_privilege('authenticated', 'public.tenant_roles', 'INSERT,UPDATE,DELETE')
       OR has_table_privilege('authenticated', 'public.tenant_permission_overrides', 'INSERT,UPDATE,DELETE') THEN
        RAISE EXCEPTION 'Client roles have a direct RBAC write privilege';
    END IF;
END;
$$;

ROLLBACK;
