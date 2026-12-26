-- Sign-in history and "sign out everywhere". Run as one transaction, before the app that goes with it.
-- PINs and passwords are never stored here.
CREATE TABLE hospitality_private.sign_in_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    member_id uuid NOT NULL REFERENCES public.tenant_members(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('signed_in', 'wrong_pin', 'locked', 'approval_wrong', 'approval_locked', 'signed_out_everywhere')),
    method text NOT NULL CHECK (method IN ('pin', 'till', 'password', 'approval', 'account')),
    device text NOT NULL DEFAULT '',
    outlet_id uuid,
    -- The sign-in service's session, so one email sign-in is listed once.
    session_id text,
    at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sign_in_event_tenant ON hospitality_private.sign_in_event (tenant_id, at DESC);
CREATE UNIQUE INDEX sign_in_event_session ON hospitality_private.sign_in_event (tenant_id, session_id) WHERE session_id IS NOT NULL;

-- Email sign-ins issued before this moment are refused.
CREATE TABLE hospitality_private.user_signout (
    user_id uuid PRIMARY KEY,
    at timestamptz NOT NULL
);

ALTER TABLE hospitality_private.sign_in_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE hospitality_private.user_signout ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hospitality_private.sign_in_event, hospitality_private.user_signout FROM PUBLIC, anon, authenticated;
