-- Test only: run on the disposable rehearsal database after the migrations, never on a real project.
BEGIN;

DO $$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
END;
$$;
INSERT INTO public.tenants (id, name, slug) VALUES ('10000000-0000-0000-0000-000000000d01', 'Seal fixture', 'seal-fixture');

CREATE FUNCTION pg_temp.add(what text) RETURNS bigint LANGUAGE sql AS $$
    SELECT hospitality_private.write_audit('log', what, '10000000-0000-0000-0000-000000000d01', NULL, 'database', NULL, p_details => '{"n": 1.50}');
    SELECT max(id) FROM hospitality_private.audit_event;
$$;
-- What the check finds in the fixture's chain. Seal 1 is of the new restaurant itself; the entries below come after it.
CREATE FUNCTION pg_temp.expect(what text, VARIADIC wanted text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    found text[];
BEGIN
    SELECT array_agg(concat_ws('|', c.problem, c.seal, c.entry - current_setting('gate.first')::bigint) ORDER BY c.problem, c.seal, c.entry)
    INTO found FROM hospitality_private.check_audit_log('10000000-0000-0000-0000-000000000d01') c;
    IF found IS DISTINCT FROM wanted THEN
        RAISE EXCEPTION '%: expected %, found %', what, wanted, found;
    END IF;
END;
$$;

SELECT hospitality_private.seal_audit_log(true);
SELECT set_config('gate.first', pg_temp.add('log.one')::text, true);
SELECT pg_temp.add('log.two');
DO $$
BEGIN
    IF hospitality_private.seal_audit_log() <> 2 OR hospitality_private.seal_audit_log() <> 0 THEN
        RAISE EXCEPTION 'New entries are not sealed exactly once';
    END IF;
END;
$$;
SELECT pg_temp.add('log.three');
SELECT hospitality_private.seal_audit_log();
SELECT pg_temp.expect('An untouched log', VARIADIC NULL::text[]);
-- The same answer wherever the reader's clock is set.
SET LOCAL timezone = 'Asia/Kolkata';
SELECT pg_temp.expect('Another time zone', VARIADIC NULL::text[]);

DO $$
DECLARE
    statement text;
BEGIN
    IF EXISTS (SELECT FROM hospitality_private.check_audit_log()) THEN
        RAISE EXCEPTION 'The whole log does not check out';
    END IF;
    FOREACH statement IN ARRAY ARRAY[
        'UPDATE hospitality_private.audit_seal SET entries = entries + 1', 'DELETE FROM hospitality_private.audit_seal',
        'UPDATE hospitality_private.audit_seal_entry SET number = number + 1', 'DELETE FROM hospitality_private.audit_seal_entry',
        'TRUNCATE hospitality_private.audit_seal', 'TRUNCATE hospitality_private.audit_seal_entry'] LOOP
        BEGIN
            EXECUTE statement;
            RAISE EXCEPTION 'Allowed: %', statement USING ERRCODE = 'P0004';
        EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
        END;
    END LOOP;
    IF has_table_privilege('authenticated', 'hospitality_private.audit_seal', 'SELECT')
       OR has_function_privilege('authenticated', 'hospitality_private.check_audit_log(uuid)', 'EXECUTE')
       OR has_function_privilege('anon', 'hospitality_private.seal_audit_log(boolean)', 'EXECUTE') THEN
        RAISE EXCEPTION 'App users can reach the seals';
    END IF;
    IF EXISTS (SELECT FROM public.tenant_roles WHERE is_system AND ('audit:export' = ANY(permission_keys)) <> (role_key = 'owner')) THEN
        RAISE EXCEPTION 'audit:export is not with exactly the owner role';
    END IF;
END;
$$;

-- With the owner's password the locks can be taken off. The seals then show what was done.
ALTER TABLE hospitality_private.audit_event DISABLE TRIGGER USER;
ALTER TABLE hospitality_private.audit_seal DISABLE TRIGGER USER;
ALTER TABLE hospitality_private.audit_seal_entry DISABLE TRIGGER USER;
SAVEPOINT clean;
UPDATE hospitality_private.audit_event SET reason = 'Rewritten' WHERE id = current_setting('gate.first')::bigint;
SELECT pg_temp.expect('A rewritten entry is named', 'entry_changed|2|0');
ROLLBACK TO clean;
DELETE FROM hospitality_private.audit_event WHERE id = current_setting('gate.first')::bigint + 1;
SELECT pg_temp.expect('A removed entry is named', 'entry_removed|2|1');
-- Hiding it by changing the fingerprint too breaks the seal.
DELETE FROM hospitality_private.audit_seal_entry WHERE event_id = current_setting('gate.first')::bigint + 1;
SELECT pg_temp.expect('A hidden removal', 'seal_broken|2');
ROLLBACK TO clean;
-- Redoing one seal breaks the next.
UPDATE hospitality_private.audit_seal SET sealed_at = '2026-01-01', hash = hospitality_private.audit_seal_hash(chain, number, '2026-01-01', entries, entries_hash, previous_hash)
WHERE chain = '10000000-0000-0000-0000-000000000d01' AND number = 2;
SELECT pg_temp.expect('A redone seal', 'seal_broken|3');
ROLLBACK TO clean;
DELETE FROM hospitality_private.audit_seal WHERE chain = '10000000-0000-0000-0000-000000000d01' AND number = 2;
SELECT pg_temp.expect('A removed seal', 'seal_broken|3', 'seal_missing|2');
ROLLBACK;
\echo Activity log seals passed
