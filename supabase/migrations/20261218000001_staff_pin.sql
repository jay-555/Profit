-- API-only credentials. Each PIN identity belongs to exactly one membership.
CREATE TABLE hospitality_private.staff_pin (
    member_id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    employee_id text NOT NULL UNIQUE,
    contact_email text,
    pin_hash text NOT NULL,
    pairing_hash bytea NOT NULL,
    temporary boolean NOT NULL DEFAULT true,
    pair_until timestamptz NOT NULL DEFAULT now() + interval '24 hours',
    failures integer NOT NULL DEFAULT 0,
    locked_until timestamptz,
    session_hash bytea UNIQUE,
    expires_at timestamptz,
    changed_by uuid NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (member_id, tenant_id) REFERENCES public.tenant_members(id, tenant_id) ON DELETE CASCADE
);
ALTER TABLE hospitality_private.staff_pin ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hospitality_private.staff_pin FROM PUBLIC, anon, authenticated;

-- Invalidate sessions on deactivation, role changes or reassignment, even if later reversed.
CREATE FUNCTION hospitality_private.invalidate_pin_session() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'tenant_members' THEN
    UPDATE hospitality_private.staff_pin SET session_hash=NULL WHERE member_id=OLD.id;
  ELSE
    UPDATE hospitality_private.staff_pin SET session_hash=NULL WHERE member_id=OLD.member_id;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION hospitality_private.invalidate_pin_session() FROM PUBLIC;
CREATE TRIGGER invalidate_pin_membership AFTER UPDATE OF role, role_id, is_active ON public.tenant_members
FOR EACH ROW EXECUTE FUNCTION hospitality_private.invalidate_pin_session();
CREATE TRIGGER invalidate_pin_assignment AFTER UPDATE OR DELETE ON public.staff_outlet_assignments
FOR EACH ROW EXECUTE FUNCTION hospitality_private.invalidate_pin_session();
