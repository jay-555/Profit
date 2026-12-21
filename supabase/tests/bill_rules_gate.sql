-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
-- To upgrade a real database, run supabase/migrations/20261221000001_bill_rules.sql instead.
BEGIN;

DO $$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database. Run the bill_rules migration instead.';
    END IF;
END;
$$;

INSERT INTO public.tenants (id, name, slug) VALUES
    ('10000000-0000-0000-0000-000000000b31', 'Bill rules fixture', 'bill-rules-fixture');

DO $$
DECLARE
    rules record;
BEGIN
    SELECT bill_round_to_rupee, cashier_discount_limit_bps, cashier_discount_cap_minor, bill_rules_updated_by INTO STRICT rules
    FROM public.tenants WHERE id = '10000000-0000-0000-0000-000000000b31';
    IF rules.bill_round_to_rupee IS DISTINCT FROM true OR rules.cashier_discount_limit_bps IS DISTINCT FROM 0
       OR rules.cashier_discount_cap_minor IS NOT NULL OR rules.bill_rules_updated_by IS NOT NULL THEN
        RAISE EXCEPTION 'New restaurants must start with round-off on and no cashier discount';
    END IF;

    UPDATE public.tenants SET cashier_discount_limit_bps = 1000, cashier_discount_cap_minor = 20000
    WHERE id = '10000000-0000-0000-0000-000000000b31';

    BEGIN
        UPDATE public.tenants SET cashier_discount_limit_bps = 10001 WHERE id = '10000000-0000-0000-0000-000000000b31';
        RAISE EXCEPTION 'A limit above 100%% was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.tenants SET cashier_discount_limit_bps = -1 WHERE id = '10000000-0000-0000-0000-000000000b31';
        RAISE EXCEPTION 'A negative limit was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.tenants SET cashier_discount_cap_minor = -1 WHERE id = '10000000-0000-0000-0000-000000000b31';
        RAISE EXCEPTION 'A negative rupee cap was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.tenants SET bill_round_to_rupee = NULL WHERE id = '10000000-0000-0000-0000-000000000b31';
        RAISE EXCEPTION 'Round-off accepted NULL';
    EXCEPTION WHEN not_null_violation THEN NULL;
    END;
END;
$$;

ROLLBACK;
