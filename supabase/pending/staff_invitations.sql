-- EMP-1 candidate: apply in a single transaction AFTER phase-9 outlet/staff foundation.
-- Do not apply to hosted database until generated versioned migration and release review.
CREATE TABLE hospitality_private.staff_invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254 AND position('@' in email) > 1),
    full_name text CHECK (full_name IS NULL OR length(btrim(full_name)) BETWEEN 1 AND 120),
    mobile_number text CHECK (mobile_number IS NULL OR mobile_number ~ '^\+[1-9][0-9]{6,14}$'),
    role_key text NOT NULL CHECK (role_key ~ '^[a-z][a-z0-9_]{0,39}$' AND role_key <> 'owner'),
    role_id uuid,
    role_revision bigint NOT NULL CHECK (role_revision >= 0),
    invited_by uuid NOT NULL,
    resolved_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','provisioning','invited','accepted','expired','cancelled')),
    delivery_state text NOT NULL DEFAULT 'pending' CHECK (delivery_state IN ('pending','sending','sent','failed','uncertain')),
    operation_id uuid NOT NULL,
    request_fingerprint bytea NOT NULL CHECK (octet_length(request_fingerprint) = 32),
    secret_digest bytea CHECK (secret_digest IS NULL OR octet_length(secret_digest) = 32),
    version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    accepted_at timestamptz,
    CONSTRAINT uq_staff_invitation_tenant_id UNIQUE (tenant_id,id),
    CONSTRAINT uq_staff_invitation_operation UNIQUE (tenant_id,operation_id),
    CONSTRAINT fk_staff_invitation_role FOREIGN KEY (tenant_id,role_key,role_id)
        REFERENCES public.tenant_roles(tenant_id,role_key,id) ON DELETE SET NULL (role_id),
    CONSTRAINT chk_staff_invitation_times CHECK (expires_at > created_at AND updated_at >= created_at),
    CONSTRAINT chk_staff_invitation_acceptance CHECK (
        (state = 'accepted' AND accepted_at IS NOT NULL AND accepted_at >= created_at AND accepted_at < expires_at)
        OR (state <> 'accepted' AND accepted_at IS NULL)),
    CONSTRAINT chk_staff_invitation_terminal_secret CHECK (
        state NOT IN ('accepted','expired','cancelled') OR secret_digest IS NULL)
);
-- Explicit expiry transition releases the unique slot; no volatile clock expression in the index.
CREATE UNIQUE INDEX uq_staff_invitation_open_email
    ON hospitality_private.staff_invitations(tenant_id,email)
    WHERE state IN ('pending','provisioning','invited');
CREATE INDEX idx_staff_invitation_expiry ON hospitality_private.staff_invitations(expires_at)
    WHERE state IN ('pending','provisioning','invited');
CREATE INDEX idx_staff_invitation_role ON hospitality_private.staff_invitations(tenant_id,role_key,role_id);
CREATE TABLE hospitality_private.staff_invitation_outlets (
    tenant_id uuid NOT NULL,
    invitation_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    PRIMARY KEY (tenant_id,invitation_id,outlet_id),
    FOREIGN KEY (tenant_id,invitation_id) REFERENCES hospitality_private.staff_invitations(tenant_id,id) ON DELETE CASCADE,
    FOREIGN KEY (outlet_id,tenant_id) REFERENCES public.outlets(id,tenant_id) ON DELETE RESTRICT
);
CREATE INDEX idx_staff_invitation_outlet ON hospitality_private.staff_invitation_outlets(outlet_id,tenant_id);
CREATE TABLE hospitality_private.staff_member_details (
    tenant_id uuid NOT NULL,
    member_id uuid NOT NULL,
    full_name text CHECK (full_name IS NULL OR length(btrim(full_name)) BETWEEN 1 AND 120),
    mobile_number text CHECK (mobile_number IS NULL OR mobile_number ~ '^\+[1-9][0-9]{6,14}$'),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id,member_id),
    FOREIGN KEY (member_id,tenant_id) REFERENCES public.tenant_members(id,tenant_id) ON DELETE CASCADE
);
ALTER TABLE hospitality_private.staff_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hospitality_private.staff_invitation_outlets ENABLE ROW LEVEL SECURITY;
ALTER TABLE hospitality_private.staff_member_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hospitality_private.staff_invitations, hospitality_private.staff_invitation_outlets,
    hospitality_private.staff_member_details FROM PUBLIC, anon, authenticated;
-- No client policies/grants, no account provisioning or activation triggers.
-- EMP-2/4 must enforce actor authority, legal state transitions, CAS, identity proof,
-- role revision/existence and active outlets before transactional acceptance.
