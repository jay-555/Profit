-- Candidate only; apply after disposable verification and explicit approval.
ALTER TABLE public.modifier_options ADD CONSTRAINT uq_modifier_option_tenant_scope UNIQUE(id,tenant_id);
CREATE TABLE public.outlet_modifier_overrides (
 tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL,
 modifier_option_id uuid NOT NULL,
 price_override numeric(10,2) CHECK(price_override>=0),
 is_available boolean NOT NULL DEFAULT true,
 updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,outlet_id,modifier_option_id),
 FOREIGN KEY(outlet_id,tenant_id) REFERENCES public.outlets(id,tenant_id) ON DELETE CASCADE,
 FOREIGN KEY(modifier_option_id,tenant_id) REFERENCES public.modifier_options(id,tenant_id) ON DELETE CASCADE
);
ALTER TABLE public.outlet_modifier_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outlet_modifier_overrides FROM PUBLIC,anon,authenticated;

-- Its changes go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_settings_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_settings_audit();
    END IF;
END;
$audit$;
