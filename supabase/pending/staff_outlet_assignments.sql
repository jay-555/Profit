-- Candidate only; generate and verify versioned migration locally.
ALTER TABLE public.tenant_members ADD CONSTRAINT uq_tenant_members_id_tenant UNIQUE (id, tenant_id);
ALTER TABLE public.outlets ADD CONSTRAINT uq_outlets_id_tenant UNIQUE (id, tenant_id);
CREATE TABLE public.staff_outlet_assignments (
    tenant_id uuid NOT NULL,
    member_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (member_id, outlet_id),
    CONSTRAINT fk_assignment_member FOREIGN KEY (member_id, tenant_id)
        REFERENCES public.tenant_members(id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_assignment_outlet FOREIGN KEY (outlet_id, tenant_id)
        REFERENCES public.outlets(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX idx_staff_assignments_outlet ON public.staff_outlet_assignments(outlet_id, tenant_id);
ALTER TABLE public.staff_outlet_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_outlet_assignments FROM PUBLIC, anon, authenticated;
-- No client policies or grants: access through authorized backend only.
