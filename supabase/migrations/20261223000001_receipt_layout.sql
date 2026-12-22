-- Bill layout settings: header line, header position, text size, and which item details print on the customer bill.
-- Run as one transaction. Existing restaurants start with a centred header, normal text, item rates and add-ons shown.
DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'tenants'
                 AND column_name IN ('receipt_header','receipt_header_align','receipt_text_size','receipt_show_item_rate','receipt_show_modifiers','receipt_show_item_tax')) THEN
        RAISE EXCEPTION 'Bill layout columns already exist; the bill layout update is already applied';
    END IF;
END;
$guard$;

ALTER TABLE public.tenants
 ADD COLUMN receipt_header text NOT NULL DEFAULT '',
 ADD COLUMN receipt_header_align text NOT NULL DEFAULT 'center',
 ADD COLUMN receipt_text_size text NOT NULL DEFAULT 'normal',
 ADD COLUMN receipt_show_item_rate boolean NOT NULL DEFAULT true,
 ADD COLUMN receipt_show_modifiers boolean NOT NULL DEFAULT true,
 ADD COLUMN receipt_show_item_tax boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT tenants_receipt_header_length CHECK (char_length(receipt_header) <= 200),
 ADD CONSTRAINT tenants_receipt_header_align_known CHECK (receipt_header_align IN ('center','left')),
 ADD CONSTRAINT tenants_receipt_text_size_known CHECK (receipt_text_size IN ('small','normal','large'));

COMMENT ON COLUMN public.tenants.receipt_header IS 'Optional line under the restaurant name on the customer bill.';
