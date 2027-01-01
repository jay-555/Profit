-- Tenant-wide accepted payment methods; no payment credentials or transactions.
ALTER TABLE public.tenants
 ADD COLUMN payment_cash boolean NOT NULL DEFAULT true,
 ADD COLUMN payment_upi boolean NOT NULL DEFAULT true,
 ADD COLUMN payment_debit_card boolean NOT NULL DEFAULT true,
 ADD COLUMN payment_credit_card boolean NOT NULL DEFAULT true,
 ADD CONSTRAINT tenants_payment_method_required CHECK (payment_cash OR payment_upi OR payment_debit_card OR payment_credit_card);
