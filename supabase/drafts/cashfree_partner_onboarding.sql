-- DRAFT MIGRATION (DO NOT AUTO-APPLY WITHOUT REVIEW).
-- Cashfree Embedded Payments Partner onboarding (Sandbox / Test Environment only).
-- Stores one Cashfree merchant record per tenant per environment.
-- Short-lived onboarding links are NEVER persisted here.

CREATE TABLE IF NOT EXISTS public.cashfree_partner_merchants (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES public.tenants(id),
    environment text NOT NULL CHECK (environment IN ('sandbox')),
    merchant_id text NOT NULL,
    onboarding_status text NOT NULL CHECK (
        onboarding_status IN ('creating', 'pending_kyc', 'under_review', 'active', 'rejected', 'unknown')
    ),
    raw_status text,
    lease_until timestamptz,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    last_synced_at timestamptz,
    UNIQUE (tenant_id, environment),
    UNIQUE (environment, merchant_id)
);

ALTER TABLE public.cashfree_partner_merchants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cashfree_partner_merchants FROM PUBLIC, anon, authenticated;

-- Its changes go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_settings_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_settings_audit();
    END IF;
END;
$audit$;
