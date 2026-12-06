ALTER TABLE public.tenants
  ADD COLUMN receipt_show_gstin boolean NOT NULL DEFAULT true,
  ADD COLUMN receipt_show_fssai boolean NOT NULL DEFAULT true,
  ADD COLUMN receipt_show_address boolean NOT NULL DEFAULT false,
  ADD COLUMN receipt_show_phone boolean NOT NULL DEFAULT false,
  ADD COLUMN receipt_show_legal_name boolean NOT NULL DEFAULT false;
