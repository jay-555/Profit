-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
-- To upgrade a real database, run supabase/migrations/20261226000001_employee_codes.sql instead.
BEGIN;

DO $$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database. Run the employee_codes migration instead.';
    END IF;
END;
$$;

INSERT INTO auth.users (id, email) VALUES
    ('20000000-0000-0000-0000-000000000c91', 'code-one@example.invalid'),
    ('20000000-0000-0000-0000-000000000c92', 'code-two@example.invalid'),
    ('20000000-0000-0000-0000-000000000c93', 'code-three@example.invalid');
INSERT INTO public.tenants (id, name, slug) VALUES
    ('10000000-0000-0000-0000-000000000c91', 'Code fixture one', 'code-fixture-one'),
    ('10000000-0000-0000-0000-000000000c92', 'Code fixture two', 'code-fixture-two');
INSERT INTO public.tenant_members (id, tenant_id, user_id, role) VALUES
    ('30000000-0000-0000-0000-000000000c91', '10000000-0000-0000-0000-000000000c91', '20000000-0000-0000-0000-000000000c91', 'waiter'),
    ('30000000-0000-0000-0000-000000000c92', '10000000-0000-0000-0000-000000000c92', '20000000-0000-0000-0000-000000000c92', 'waiter'),
    ('30000000-0000-0000-0000-000000000c93', '10000000-0000-0000-0000-000000000c91', '20000000-0000-0000-0000-000000000c93', 'waiter');

-- Two restaurants may use one code.
INSERT INTO hospitality_private.staff_pin (member_id, tenant_id, employee_id, pin_hash, pairing_hash, changed_by) VALUES
    ('30000000-0000-0000-0000-000000000c91', '10000000-0000-0000-0000-000000000c91', 'RAVI', 'x', '\x01', '20000000-0000-0000-0000-000000000c91'),
    ('30000000-0000-0000-0000-000000000c92', '10000000-0000-0000-0000-000000000c92', 'RAVI', 'x', '\x02', '20000000-0000-0000-0000-000000000c92');

DO $$
DECLARE
    bad text;
BEGIN
    -- The same restaurant may not, and codes must be 2 to 12 capitals or digits (or an older EMP code).
    FOREACH bad IN ARRAY ARRAY['RAVI', 'ravi', 'A', 'ABCDEFGHIJKLM', 'R-1'] LOOP
        BEGIN
            INSERT INTO hospitality_private.staff_pin (member_id, tenant_id, employee_id, pin_hash, pairing_hash, changed_by)
            VALUES ('30000000-0000-0000-0000-000000000c93', '10000000-0000-0000-0000-000000000c91', bad, 'x', '\x03',
                    '20000000-0000-0000-0000-000000000c91');
            RAISE EXCEPTION 'Accepted code %', bad;
        EXCEPTION WHEN unique_violation OR check_violation THEN NULL;
        END;
    END LOOP;
    INSERT INTO hospitality_private.staff_pin (member_id, tenant_id, employee_id, pin_hash, pairing_hash, changed_by)
    VALUES ('30000000-0000-0000-0000-000000000c93', '10000000-0000-0000-0000-000000000c91', 'EMP0123456789', 'x', '\x03',
            '20000000-0000-0000-0000-000000000c91');
END;
$$;

ROLLBACK;
