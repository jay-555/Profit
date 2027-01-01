-- Outlet-scoped staff roles and database-driven outlet GST tax policies.

ALTER TABLE public.tenant_roles
    ADD CONSTRAINT uq_tenant_roles_id_tenant UNIQUE (tenant_id, id);

ALTER TABLE public.staff_outlet_assignments
    ADD COLUMN role_id uuid NULL,
    ADD CONSTRAINT fk_assignment_role FOREIGN KEY (tenant_id, role_id)
        REFERENCES public.tenant_roles (tenant_id, id) ON DELETE RESTRICT;

CREATE INDEX idx_staff_assignments_role
    ON public.staff_outlet_assignments (tenant_id, role_id)
    WHERE role_id IS NOT NULL;

CREATE FUNCTION hospitality_private.guard_outlet_assignment_role()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    member_role text;
    assigned_role_key text;
BEGIN
    IF NEW.role_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT role INTO STRICT member_role
    FROM public.tenant_members
    WHERE id = NEW.member_id AND tenant_id = NEW.tenant_id;

    IF member_role = 'owner' THEN
        RAISE EXCEPTION 'Owners cannot receive outlet-scoped role overrides.';
    END IF;

    SELECT role_key INTO STRICT assigned_role_key
    FROM public.tenant_roles
    WHERE id = NEW.role_id AND tenant_id = NEW.tenant_id;

    IF assigned_role_key = 'owner' THEN
        RAISE EXCEPTION 'Owner role cannot be assigned at outlet level.';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION hospitality_private.guard_outlet_assignment_role() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_guard_outlet_assignment_role
    BEFORE INSERT OR UPDATE OF tenant_id, member_id, role_id
    ON public.staff_outlet_assignments
    FOR EACH ROW
    EXECUTE FUNCTION hospitality_private.guard_outlet_assignment_role();

CREATE FUNCTION hospitality_private.effective_permissions(target_member uuid, target_outlet uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path = '' AS $$
    WITH member_context AS (
        SELECT m.id,
               m.role,
               CASE
                   WHEN m.role = 'owner' OR target_outlet IS NULL THEN m.role_id
                   ELSE COALESCE(
                       (SELECT a.role_id
                        FROM public.staff_outlet_assignments a
                        WHERE a.tenant_id = m.tenant_id
                          AND a.member_id = m.id
                          AND a.outlet_id = target_outlet),
                       m.role_id)
               END AS effective_role_id,
               m.tenant_id
        FROM public.tenant_members m
        WHERE m.id = target_member
    ), resolved_role AS (
        SELECT mc.id, mc.role, r.permission_keys
        FROM member_context mc
        JOIN public.tenant_roles r
          ON r.tenant_id = mc.tenant_id AND r.id = mc.effective_role_id
    ), active_overrides AS (
        SELECT o.permission_key, o.allowed
        FROM public.tenant_permission_overrides o
        JOIN resolved_role rr ON rr.id = o.member_id AND rr.role <> 'owner'
        WHERE o.expires_at IS NULL OR o.expires_at > statement_timestamp()
    ), grants(permission_key) AS (
        SELECT unnest(permission_keys) FROM resolved_role
        UNION SELECT permission_key FROM active_overrides WHERE allowed
        EXCEPT SELECT permission_key FROM active_overrides WHERE NOT allowed
    ), implications(manage, read) AS (
        VALUES ('menu:manage', 'menu:read'), ('tables:manage', 'tables:read')
    )
    SELECT ARRAY(
        SELECT * FROM grants
        UNION SELECT i.read FROM implications i JOIN grants g ON g.permission_key = i.manage
        EXCEPT SELECT permission_key FROM active_overrides WHERE NOT allowed
    );
$$;

REVOKE EXECUTE ON FUNCTION hospitality_private.effective_permissions(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE TABLE public.outlet_tax_policies (
    tenant_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    tax_category text NOT NULL CHECK (btrim(tax_category) <> '' AND length(tax_category) <= 40 AND position(':' in tax_category) = 0),
    treatment text NOT NULL CHECK (treatment IN ('exempt', 'zero_rated', 'intra_state', 'inter_state')),
    price_mode text NOT NULL CHECK (price_mode IN ('inclusive', 'exclusive')),
    cgst_bps integer NOT NULL CHECK (cgst_bps BETWEEN 0 AND 10000),
    sgst_bps integer NOT NULL CHECK (sgst_bps BETWEEN 0 AND 10000),
    igst_bps integer NOT NULL CHECK (igst_bps BETWEEN 0 AND 10000),
    is_approved boolean NOT NULL DEFAULT true,
    updated_by uuid NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, outlet_id, tax_category),
    CONSTRAINT fk_outlet_tax_policy_outlet FOREIGN KEY (outlet_id, tenant_id)
        REFERENCES public.outlets (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT chk_outlet_tax_treatment_rates CHECK (
        (treatment IN ('exempt', 'zero_rated') AND cgst_bps = 0 AND sgst_bps = 0 AND igst_bps = 0)
        OR (treatment = 'intra_state' AND igst_bps = 0)
        OR (treatment = 'inter_state' AND cgst_bps = 0 AND sgst_bps = 0)
    )
);

ALTER TABLE public.outlet_tax_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outlet_tax_policies FROM PUBLIC, anon, authenticated;
