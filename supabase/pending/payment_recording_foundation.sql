-- Additive candidate only. Apply after billing_foundation.sql in one transaction.
-- Existing payments have no reliable tender or replay evidence. Fail closed rather than inventing history.
LOCK TABLE public.restaurant_bill_payments IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
 IF EXISTS (SELECT 1 FROM public.restaurant_bill_payments) THEN
  RAISE EXCEPTION 'Existing payment history requires explicit reconciliation';
 END IF;
END $guard$;
ALTER TABLE public.restaurant_bill_events
 ADD CONSTRAINT bill_events_payment_reference_unique UNIQUE(bill_id,tenant_id,outlet_id,version,operation_id,event_type,actor_id);
ALTER TABLE public.restaurant_bill_payments
 ADD COLUMN cash_tendered_minor bigint,
 ADD COLUMN cash_change_minor bigint NOT NULL,
 ADD COLUMN resulting_bill_version bigint NOT NULL,
 ADD COLUMN remaining_minor bigint NOT NULL,
 ADD COLUMN audit_event_type text NOT NULL DEFAULT 'payment_recorded',
 ADD CONSTRAINT bill_payment_tender_check CHECK (
   (method='cash' AND cash_tendered_minor IS NOT NULL AND cash_tendered_minor BETWEEN amount_minor AND 100000000000 AND cash_change_minor=cash_tendered_minor-amount_minor)
   OR (method<>'cash' AND cash_tendered_minor IS NULL AND cash_change_minor=0)),
 ADD CONSTRAINT bill_payment_replay_check CHECK (resulting_bill_version>0 AND remaining_minor BETWEEN 0 AND 100000000000),
 ADD CONSTRAINT bill_payment_event_type_check CHECK (audit_event_type='payment_recorded'),
 ADD CONSTRAINT bill_payment_version_unique UNIQUE(bill_id,resulting_bill_version),
 ADD CONSTRAINT bill_payment_event_fk FOREIGN KEY(bill_id,tenant_id,outlet_id,resulting_bill_version,operation_id,audit_event_type,recorded_by)
 REFERENCES public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,operation_id,event_type,actor_id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
-- Do not expose payment data through the Data API.
REVOKE ALL ON public.restaurant_bill_payments FROM PUBLIC,anon,authenticated;
