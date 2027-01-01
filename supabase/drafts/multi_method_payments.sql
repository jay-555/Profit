-- REVIEW ONLY. Requires session_billing, service_corrections and bill_tips_and_dues.
-- Deploy compatible readers before cutover. Run as one transaction after reconciliation.
BEGIN;
ALTER TABLE public.restaurant_bill_payments DROP CONSTRAINT bill_payment_method_check,
 ADD CONSTRAINT bill_payment_method_check CHECK(method IN
 ('cash','upi','debit_card','credit_card','due','bank_transfer','card','netbanking','wallet','other_gateway','other'));

CREATE TABLE public.outlet_payment_preferences (
 tenant_id uuid NOT NULL REFERENCES public.tenants, outlet_id uuid NOT NULL REFERENCES public.outlets,
 FOREIGN KEY(outlet_id,tenant_id) REFERENCES public.outlets(id,tenant_id),
 version bigint NOT NULL CHECK(version>0), policy jsonb NOT NULL, updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,outlet_id)
);
CREATE TABLE public.payment_oauth_state (
 nonce uuid PRIMARY KEY,tenant_id uuid NOT NULL, actor uuid NOT NULL, mode text NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes'
);
CREATE TABLE public.payment_connections (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES public.tenants,
 mode text NOT NULL CHECK(mode IN ('test','live')), merchant text NOT NULL,
 -- Direct credentials stay in backend secrets. Only a fingerprint of the public test Key ID is stored.
 auth_type text NOT NULL DEFAULT 'oauth' CHECK(auth_type IN ('oauth','api_key')),
 credentials text, expires_at timestamptz, active boolean NOT NULL DEFAULT true,
 CONSTRAINT payment_connection_auth_check CHECK (
   (auth_type='oauth' AND merchant NOT LIKE 'test-key:%' AND credentials IS NOT NULL AND expires_at IS NOT NULL)
   OR (auth_type='api_key' AND mode='test' AND merchant ~ '^test-key:[A-F0-9]{64}$'
       AND credentials IS NULL AND expires_at IS NULL)
 ),
 refresh_until timestamptz, connected_by uuid NOT NULL, UNIQUE(id,tenant_id), UNIQUE(mode,merchant)
);
CREATE UNIQUE INDEX payment_one_connection ON public.payment_connections(tenant_id,mode) WHERE active;
CREATE TABLE public.restaurant_payment_attempts (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, outlet_id uuid NOT NULL, bill_id uuid NOT NULL,
 actor uuid NOT NULL, operation_id uuid NOT NULL, version bigint NOT NULL,
 method text NOT NULL CHECK(method IN ('upi','bank_transfer','debit_card','credit_card','gateway')),
 amount bigint NOT NULL CHECK(amount BETWEEN 1 AND 100000000000),
 status text NOT NULL CHECK(status IN ('creating','pending','confirmed','rejected','review')),
 destination text NOT NULL, reference text, verified_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
 next_check timestamptz DEFAULT now(), resolved_at timestamptz, connection_id uuid, provider_order text, provider_payment text,
 CHECK((method='gateway')=(connection_id IS NOT NULL)),
 UNIQUE(tenant_id,outlet_id,operation_id), UNIQUE(connection_id,provider_order), UNIQUE(connection_id,provider_payment),
 FOREIGN KEY(connection_id,tenant_id) REFERENCES public.payment_connections(id,tenant_id),
 FOREIGN KEY(bill_id,outlet_id,tenant_id) REFERENCES public.restaurant_bills(id,outlet_id,tenant_id)
);
CREATE UNIQUE INDEX payment_manual_reference ON public.restaurant_payment_attempts
 (tenant_id, (CASE WHEN method IN ('credit_card','debit_card') THEN lower(destination) ELSE 'bank' END),reference)
 WHERE status='confirmed' AND method<>'gateway';
CREATE UNIQUE INDEX payment_one_gateway ON public.restaurant_payment_attempts(bill_id)
 WHERE method='gateway' AND status IN ('creating','pending','review');
CREATE INDEX payment_attempts_bill ON public.restaurant_payment_attempts(tenant_id,outlet_id,bill_id,status);
CREATE TABLE public.payment_webhook_inbox (
 mode text NOT NULL, event_id text NOT NULL, merchant text NOT NULL, kind text NOT NULL,
 resource_id text NOT NULL, received_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz,
 PRIMARY KEY(mode,event_id)
);
-- Refuse to execute old approvals that might already have been paid outside this application.
ALTER TABLE public.restaurant_financial_corrections ADD COLUMN execution_supported boolean NOT NULL DEFAULT false;
ALTER TABLE public.restaurant_financial_corrections ALTER COLUMN execution_supported SET DEFAULT true;
CREATE INDEX payment_inbox_outstanding ON public.payment_webhook_inbox(mode,merchant,resource_id) WHERE processed_at IS NULL;
CREATE INDEX payment_capture_retry ON public.restaurant_payment_attempts(next_check) WHERE status='pending' AND method='gateway';
CREATE TABLE public.restaurant_payment_refunds (
 correction_id uuid PRIMARY KEY REFERENCES public.restaurant_financial_corrections,
 payment_id uuid NOT NULL REFERENCES public.restaurant_bill_payments, tenant_id uuid NOT NULL,
 outlet_id uuid NOT NULL, amount bigint NOT NULL CHECK(amount>0), actor uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('submitted','processed','review')), reference text,
 processed_at timestamptz, next_check timestamptz DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,reference)
);
CREATE TABLE public.restaurant_payment_activity (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tenant_id uuid NOT NULL, outlet_id uuid,
 actor uuid NOT NULL, action text NOT NULL, subject uuid NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now()
);
DO $secure$
DECLARE relation_name text;
BEGIN
 FOREACH relation_name IN ARRAY ARRAY['payment_oauth_state','outlet_payment_preferences','payment_connections',
 'restaurant_payment_attempts','payment_webhook_inbox','restaurant_payment_refunds','restaurant_payment_activity']
 LOOP
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation_name);
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',relation_name);
 END LOOP;
END $secure$;
-- The settings changes here go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_settings_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_settings_audit();
    END IF;
END;
$audit$;

-- Its entries go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_money_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_money_audit();
    END IF;
END;
$audit$;
COMMIT;
