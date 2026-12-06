ALTER TABLE public.tenants
 ADD COLUMN receipt_paper_width integer NOT NULL DEFAULT 80 CHECK (receipt_paper_width IN (58, 80)),
 ADD COLUMN receipt_footer text NOT NULL DEFAULT 'Thank you! Visit again.' CHECK (char_length(receipt_footer) <= 200),
 ADD COLUMN receipt_show_payment boolean NOT NULL DEFAULT true;
