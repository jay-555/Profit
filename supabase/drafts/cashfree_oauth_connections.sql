-- DRAFT MIGRATION (DO NOT AUTO-APPLY WITHOUT REVIEW).
-- Cashfree Partner OAuth connections (Sandbox / Test Environment only).
-- Stores encrypted OAuth tokens per tenant. Tokens are NEVER returned to the browser.

CREATE TABLE IF NOT EXISTS public.cashfree_oauth_connections (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES public.tenants(id),
    environment text NOT NULL CHECK (environment IN ('sandbox')),
    merchant_id text NOT NULL,
    encrypted_grant text NOT NULL,
    expires_at timestamptz NOT NULL,
    active boolean NOT NULL DEFAULT true,
    connected_by uuid NOT NULL,
    connected_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, environment)
);

ALTER TABLE public.cashfree_oauth_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cashfree_oauth_connections FROM PUBLIC, anon, authenticated;

-- Its changes go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_settings_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_settings_audit();
    END IF;
END;
$audit$;
