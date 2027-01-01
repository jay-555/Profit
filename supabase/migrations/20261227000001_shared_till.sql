-- Several devices per person, and shared tills. Run as one transaction, before the app that goes with it.
-- Today's paired browsers and signed-in sessions carry over.
CREATE TABLE hospitality_private.till (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    outlet_id uuid NOT NULL,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
    token_hash bytea NOT NULL UNIQUE,
    idle_minutes integer NOT NULL DEFAULT 5 CHECK (idle_minutes BETWEEN 1 AND 60),
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz,
    FOREIGN KEY (outlet_id, tenant_id) REFERENCES public.outlets(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX idx_till_tenant ON hospitality_private.till (tenant_id);

-- One row per paired browser of a person, or per person on a till. Each holds its own session.
CREATE TABLE hospitality_private.staff_device (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id uuid NOT NULL REFERENCES hospitality_private.staff_pin(member_id) ON DELETE CASCADE,
    till_id uuid REFERENCES hospitality_private.till(id) ON DELETE CASCADE,
    device_hash bytea UNIQUE,
    label text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz,
    session_hash bytea UNIQUE,
    expires_at timestamptz,
    CHECK ((till_id IS NULL) = (device_hash IS NOT NULL))
);
CREATE INDEX idx_staff_device_member ON hospitality_private.staff_device (member_id);
CREATE UNIQUE INDEX staff_device_till_member ON hospitality_private.staff_device (till_id, member_id) WHERE till_id IS NOT NULL;

ALTER TABLE hospitality_private.till ENABLE ROW LEVEL SECURITY;
ALTER TABLE hospitality_private.staff_device ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hospitality_private.till, hospitality_private.staff_device FROM PUBLIC, anon, authenticated;

INSERT INTO hospitality_private.staff_device (member_id, device_hash, label, session_hash, expires_at)
SELECT member_id, pairing_hash, 'Paired browser', session_hash, expires_at
FROM hospitality_private.staff_pin WHERE NOT temporary;
-- pairing_hash now only holds a waiting setup code, and sessions live on the device rows.
UPDATE hospitality_private.staff_pin SET pair_until = now() WHERE NOT temporary;
UPDATE hospitality_private.staff_pin SET session_hash = NULL, expires_at = NULL WHERE session_hash IS NOT NULL;

-- Deactivation, role changes and reassignment sign a person out everywhere. Their devices stay paired.
CREATE OR REPLACE FUNCTION hospitality_private.invalidate_pin_session() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    person uuid;
BEGIN
    IF TG_TABLE_NAME = 'tenant_members' THEN
        person := OLD.id;
    ELSE
        person := OLD.member_id;
    END IF;
    UPDATE hospitality_private.staff_pin SET session_hash = NULL WHERE member_id = person;
    UPDATE hospitality_private.staff_device SET session_hash = NULL WHERE member_id = person;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION hospitality_private.invalidate_pin_session() FROM PUBLIC;
