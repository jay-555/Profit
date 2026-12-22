-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
-- To upgrade a real database, run supabase/migrations/20261223000001_receipt_layout.sql instead.
BEGIN;

DO $$
DECLARE
    tenant uuid := '10000000-0000-0000-0000-000000000d31';
    layout record;
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database. Run the receipt_layout migration instead.';
    END IF;
    INSERT INTO public.tenants (id, name, slug) VALUES (tenant, 'Bill layout fixture', 'bill-layout-fixture');
    SELECT receipt_header, receipt_header_align, receipt_text_size, receipt_show_item_rate, receipt_show_modifiers, receipt_show_item_tax
    INTO STRICT layout FROM public.tenants WHERE id = tenant;
    IF layout IS DISTINCT FROM ROW(''::text, 'center'::text, 'normal'::text, true, true, false) THEN
        RAISE EXCEPTION 'New restaurants must start with the standard bill layout';
    END IF;
    BEGIN
        UPDATE public.tenants SET receipt_text_size = 'huge' WHERE id = tenant;
        RAISE EXCEPTION 'An unknown text size was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.tenants SET receipt_header_align = 'right' WHERE id = tenant;
        RAISE EXCEPTION 'An unknown header position was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.tenants SET receipt_header = repeat('x', 201) WHERE id = tenant;
        RAISE EXCEPTION 'A header that is too long was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END;
$$;

ROLLBACK;
