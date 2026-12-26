-- Review only. Apply separately after multi_method_payments and Cashfree onboarding.
-- Existing Razorpay credentials and connection uniqueness remain unchanged.
BEGIN;
ALTER TABLE public.payment_connections
  DROP CONSTRAINT payment_connections_mode_check,
  DROP CONSTRAINT payment_connections_auth_type_check,
  DROP CONSTRAINT payment_connection_auth_check,
  ADD CONSTRAINT payment_connections_mode_check CHECK (mode IN ('test','live','cashfree_sandbox')),
  ADD CONSTRAINT payment_connections_auth_type_check CHECK (auth_type IN ('oauth','api_key','cashfree_partner','cashfree_oauth')),
  ADD CONSTRAINT payment_connection_auth_check CHECK (
    (auth_type='oauth' AND mode IN ('test','live') AND merchant NOT LIKE 'test-key:%'
      AND credentials IS NOT NULL AND expires_at IS NOT NULL)
    OR (auth_type='api_key' AND mode='test' AND merchant ~ '^test-key:[A-F0-9]{64}$'
      AND credentials IS NULL AND expires_at IS NULL)
    OR (auth_type IN ('cashfree_partner','cashfree_oauth') AND mode='cashfree_sandbox'
      AND length(trim(merchant))>0 AND credentials IS NULL AND expires_at IS NULL)
  );
COMMIT;
