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
    ('20000000-0000-0000-0000-000000000e01', 'access-owner@example.invalid'),
    ('20000000-0000-0000-0000-000000000e02', 'access-admin@example.invalid');
INSERT INTO public.tenants (id, name, slug) VALUES
    ('10000000-0000-0000-0000-000000000e01', 'Access fixture', 'access-fixture'),
    ('10000000-0000-0000-0000-000000000e02', 'Access other', 'access-other');
INSERT INTO public.tenant_members (id, tenant_id, user_id, role) VALUES
    ('30000000-0000-0000-0000-000000000e01', '10000000-0000-0000-0000-000000000e01', '20000000-0000-0000-0000-000000000e01', 'owner'),
    ('30000000-0000-0000-0000-000000000e02', '10000000-0000-0000-0000-000000000e01', '20000000-0000-0000-0000-000000000e02', 'admin'),
    ('30000000-0000-0000-0000-000000000e03', '10000000-0000-0000-0000-000000000e02', '20000000-0000-0000-0000-000000000e01', 'owner');
INSERT INTO public.outlets (id, tenant_id, name) VALUES
    ('40000000-0000-0000-0000-000000000e01', '10000000-0000-0000-0000-000000000e01', 'Main');
INSERT INTO public.inventory_suppliers (tenant_id, name) VALUES ('10000000-0000-0000-0000-000000000e01', 'Fixture supplier');

INSERT INTO hospitality_private.admin_access (tenant_id, user_id, permission_key, allowed, changed_by) VALUES
    ('10000000-0000-0000-0000-000000000e01', '20000000-0000-0000-0000-000000000e01', 'inventory:read', false, '20000000-0000-0000-0000-000000000e01'),
    ('10000000-0000-0000-0000-000000000e01', '20000000-0000-0000-0000-000000000e01', 'inventory:manage', false, '20000000-0000-0000-0000-000000000e01'),
    ('10000000-0000-0000-0000-000000000e01', '20000000-0000-0000-0000-000000000e01', 'tenant:manage', false, '20000000-0000-0000-0000-000000000e01'),
    ('10000000-0000-0000-0000-000000000e01', '20000000-0000-0000-0000-000000000e02', 'tenant:manage', true, '20000000-0000-0000-0000-000000000e01'),
    ('10000000-0000-0000-0000-000000000e01', '20000000-0000-0000-0000-000000000e02', 'menu:manage', false, '20000000-0000-0000-0000-000000000e01');

DO $$
DECLARE
    owner uuid := '30000000-0000-0000-0000-000000000e01';
    admin uuid := '30000000-0000-0000-0000-000000000e02';
    outlet uuid := '40000000-0000-0000-0000-000000000e01';
    grants text[];
BEGIN
    grants := hospitality_private.effective_permissions(owner);
    IF grants && ARRAY['inventory:read', 'inventory:manage', 'tenant:manage'] OR NOT grants @> ARRAY['menu:manage', 'billing:read'] THEN
        RAISE EXCEPTION 'An owner kept a feature that was turned off, or lost another';
    END IF;
    IF hospitality_private.effective_permissions(owner, outlet) && ARRAY['inventory:read'] THEN
        RAISE EXCEPTION 'An owner kept a feature at the outlet';
    END IF;
    IF NOT 'inventory:read' = ANY(hospitality_private.effective_permissions('30000000-0000-0000-0000-000000000e03')) THEN
        RAISE EXCEPTION 'A decision reached another restaurant';
    END IF;

    -- The restaurant cannot undo it.
    INSERT INTO public.tenant_permission_overrides (member_id, permission_key, allowed) VALUES (admin, 'menu:manage', true);
    grants := hospitality_private.effective_permissions(admin);
    IF 'menu:manage' = ANY(grants) OR NOT 'tenant:manage' = ANY(grants) THEN
        RAISE EXCEPTION 'A restaurant override beat the Super Admin, or an added feature is missing';
    END IF;

    -- "Off" follows the person into another role; "on" does not.
    UPDATE public.tenant_members SET role = 'viewer' WHERE id = admin;
    IF hospitality_private.effective_permissions(admin) && ARRAY['menu:manage', 'tenant:manage'] THEN
        RAISE EXCEPTION 'A changed role kept an added feature or lost a block';
    END IF;
    UPDATE public.tenant_members SET role = 'admin' WHERE id = admin;

    -- Removing someone and adding them again does not reset it.
    DELETE FROM public.tenant_members WHERE id = admin;
    INSERT INTO public.tenant_members (id, tenant_id, user_id, role)
    VALUES (admin, '10000000-0000-0000-0000-000000000e01', '20000000-0000-0000-0000-000000000e02', 'admin');
    IF 'menu:manage' = ANY(hospitality_private.effective_permissions(admin)) THEN
        RAISE EXCEPTION 'Adding someone again reset their access';
    END IF;
END;
$$;

-- Direct database access follows the same decisions.
GRANT SELECT, INSERT, UPDATE ON public.outlets, public.inventory_suppliers TO authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"20000000-0000-0000-0000-000000000e01"}', true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.inventory_suppliers WHERE tenant_id = '10000000-0000-0000-0000-000000000e01') THEN
        RAISE EXCEPTION 'Inventory was readable with the feature off';
    END IF;
    UPDATE public.outlets SET name = 'Renamed' WHERE id = '40000000-0000-0000-0000-000000000e01';
    IF FOUND THEN RAISE EXCEPTION 'An outlet was changed with Setup off'; END IF;
    BEGIN
        INSERT INTO public.inventory_suppliers (tenant_id, name) VALUES ('10000000-0000-0000-0000-000000000e01', 'Blocked');
        RAISE EXCEPTION 'Inventory was writable with the feature off';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    INSERT INTO public.inventory_suppliers (tenant_id, name) VALUES ('10000000-0000-0000-0000-000000000e02', 'Allowed');
END;
$$;

ROLLBACK;
