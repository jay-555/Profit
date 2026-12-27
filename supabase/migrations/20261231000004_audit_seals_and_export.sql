-- Seals over the activity log, a check that finds what was altered, and the permission to export it.
-- Run as one transaction after 20261231000003_audit_money_and_orders.sql, before the app that goes with it.
-- A seal is a fingerprint of new entries and of the seal before it, so altering an old entry breaks every seal after it.
-- Someone with the database owner's password could still rebuild all of them; the daily copy kept elsewhere shows that.

-- One chain for each restaurant, and one (all zeros) for entries that belong to none.
CREATE TABLE hospitality_private.audit_seal (
    chain uuid NOT NULL,
    number bigint NOT NULL CHECK (number > 0),
    sealed_at timestamptz NOT NULL,
    entries bigint NOT NULL CHECK (entries > 0),
    entries_hash bytea NOT NULL,
    previous_hash bytea NOT NULL,
    hash bytea NOT NULL,
    PRIMARY KEY (chain, number)
);
-- Each entry's own fingerprint, so a check can name the entry and not only the seal.
CREATE TABLE hospitality_private.audit_seal_entry (
    event_id bigint PRIMARY KEY,
    chain uuid NOT NULL,
    number bigint NOT NULL,
    hash bytea NOT NULL
);
CREATE INDEX idx_audit_seal_entry_seal ON hospitality_private.audit_seal_entry (chain, number, event_id);

DO $$
DECLARE
    sealed text;
BEGIN
    FOREACH sealed IN ARRAY ARRAY['audit_seal', 'audit_seal_entry'] LOOP
        EXECUTE format('ALTER TABLE hospitality_private.%I ENABLE ROW LEVEL SECURITY', sealed);
        EXECUTE format('REVOKE ALL ON hospitality_private.%I FROM PUBLIC, anon, authenticated', sealed);
        EXECUTE format('CREATE TRIGGER seals_are_append_only BEFORE UPDATE OR DELETE ON hospitality_private.%I
            FOR EACH ROW EXECUTE FUNCTION hospitality_private.refuse_history_change()', sealed);
        EXECUTE format('CREATE TRIGGER seals_are_never_emptied BEFORE TRUNCATE ON hospitality_private.%I
            FOR EACH STATEMENT EXECUTE FUNCTION hospitality_private.refuse_history_change()', sealed);
        EXECUTE format('ALTER TABLE hospitality_private.%I ENABLE ALWAYS TRIGGER seals_are_append_only', sealed);
        EXECUTE format('ALTER TABLE hospitality_private.%I ENABLE ALWAYS TRIGGER seals_are_never_emptied', sealed);
    END LOOP;
END;
$$;

-- Every column by name: a column added to the log later must not change the fingerprint of an older entry.
CREATE FUNCTION hospitality_private.audit_entry_hash(e hospitality_private.audit_event)
RETURNS bytea LANGUAGE sql STABLE SET search_path = '' SET timezone = 'UTC' AS $$
    SELECT sha256(convert_to(jsonb_build_array(e.id, e.at, e.recorded_at, e.category, e.action, e.tenant_id, e.tenant_name, e.outlet_id, e.outlet_name,
        e.actor_kind, e.actor_id, e.actor_name, e.actor_role, e.subject_id, e.subject_name, e.details, e.reason, e.device, e.source, e.imported)::text, 'UTF8'));
$$;

CREATE FUNCTION hospitality_private.audit_seal_hash(chain uuid, number bigint, sealed_at timestamptz, entries bigint, entries_hash bytea, previous_hash bytea)
RETURNS bytea LANGUAGE sql STABLE SET search_path = '' SET timezone = 'UTC' AS $$
    SELECT sha256(convert_to(jsonb_build_array(chain, number, sealed_at, entries, encode(entries_hash, 'hex'), encode(previous_hash, 'hex'))::text, 'UTF8'));
$$;

-- Seals every entry that has none, and returns how many. The app calls it each minute. It runs apart from sales, so no till ever
-- waits for a seal. An entry saved while this runs is picked up the next time.
CREATE FUNCTION hospitality_private.seal_audit_log(everything boolean DEFAULT false)
RETURNS bigint LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    -- Ids are not saved in order, so the last stretch is looked at again each time. A check looks at all of them.
    from_id bigint := CASE WHEN everything THEN 0 ELSE COALESCE((SELECT max(s.event_id) FROM hospitality_private.audit_seal_entry s), 0) - 10000 END;
    sealed bigint;
BEGIN
    -- One at a time, or two servers would write the same seal.
    PERFORM pg_advisory_xact_lock(hashtextextended('seal_audit_log', 0));
    WITH fresh AS (
        SELECT e.id, COALESCE(e.tenant_id, '00000000-0000-0000-0000-000000000000') AS chain, hospitality_private.audit_entry_hash(e) AS hash
        FROM hospitality_private.audit_event e
        WHERE e.id > from_id AND NOT EXISTS (SELECT FROM hospitality_private.audit_seal_entry s WHERE s.event_id = e.id)
    ), chains AS (
        SELECT f.chain, count(*) AS entries, sha256(convert_to(string_agg(f.id || ':' || encode(f.hash, 'hex'), ',' ORDER BY f.id), 'UTF8')) AS entries_hash
        FROM fresh f GROUP BY f.chain
    ), numbered AS (
        SELECT c.*, COALESCE(last.number, 0) + 1 AS number, COALESCE(last.hash, ''::bytea) AS previous_hash, clock_timestamp() AS sealed_at
        FROM chains c LEFT JOIN LATERAL (SELECT s.number, s.hash FROM hospitality_private.audit_seal s
            WHERE s.chain = c.chain ORDER BY s.number DESC LIMIT 1) last ON true
    ), seals AS (
        INSERT INTO hospitality_private.audit_seal (chain, number, sealed_at, entries, entries_hash, previous_hash, hash)
        SELECT n.chain, n.number, n.sealed_at, n.entries, n.entries_hash, n.previous_hash,
            hospitality_private.audit_seal_hash(n.chain, n.number, n.sealed_at, n.entries, n.entries_hash, n.previous_hash)
        FROM numbered n RETURNING chain, number
    )
    INSERT INTO hospitality_private.audit_seal_entry (event_id, chain, number, hash)
    SELECT f.id, f.chain, s.number, f.hash FROM fresh f JOIN seals s ON s.chain = f.chain;
    GET DIAGNOSTICS sealed = ROW_COUNT;
    RETURN sealed;
END;
$$;

-- What does not match, for one chain or for all of them. No rows means nothing sealed was altered.
CREATE FUNCTION hospitality_private.check_audit_log(only_chain uuid DEFAULT NULL)
RETURNS TABLE (problem text, chain uuid, seal bigint, entry bigint) LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT CASE WHEN e.id IS NULL THEN 'entry_removed' ELSE 'entry_changed' END, s.chain, s.number, s.event_id
    FROM hospitality_private.audit_seal_entry s LEFT JOIN hospitality_private.audit_event e ON e.id = s.event_id
    WHERE (only_chain IS NULL OR s.chain = only_chain) AND (e.id IS NULL OR s.hash <> hospitality_private.audit_entry_hash(e))
    UNION ALL
    -- The seal no longer matches its entries, itself, or the seal before it.
    SELECT 'seal_broken', q.chain, q.number, NULL FROM (
        SELECT s.*, lag(s.hash) OVER chained AS before_hash, lag(s.number) OVER chained AS before_number, n.entries AS found, n.digest
        FROM hospitality_private.audit_seal s
        LEFT JOIN (SELECT x.chain, x.number, count(*) AS entries,
                sha256(convert_to(string_agg(x.event_id || ':' || encode(x.hash, 'hex'), ',' ORDER BY x.event_id), 'UTF8')) AS digest
            FROM hospitality_private.audit_seal_entry x WHERE only_chain IS NULL OR x.chain = only_chain GROUP BY x.chain, x.number) n
          ON n.chain = s.chain AND n.number = s.number
        WHERE only_chain IS NULL OR s.chain = only_chain
        WINDOW chained AS (PARTITION BY s.chain ORDER BY s.number)) q
    WHERE q.found IS DISTINCT FROM q.entries OR q.digest IS DISTINCT FROM q.entries_hash
       OR q.hash <> hospitality_private.audit_seal_hash(q.chain, q.number, q.sealed_at, q.entries, q.entries_hash, q.previous_hash)
       OR q.previous_hash <> COALESCE(q.before_hash, ''::bytea) OR q.number <> COALESCE(q.before_number, 0) + 1
    UNION ALL
    SELECT 'seal_missing', x.chain, x.number, NULL FROM hospitality_private.audit_seal_entry x
    WHERE (only_chain IS NULL OR x.chain = only_chain)
      AND NOT EXISTS (SELECT FROM hospitality_private.audit_seal s WHERE s.chain = x.chain AND s.number = x.number)
    GROUP BY x.chain, x.number
    ORDER BY 2, 3, 4;
$$;

REVOKE EXECUTE ON FUNCTION hospitality_private.audit_entry_hash(hospitality_private.audit_event),
    hospitality_private.audit_seal_hash(uuid, bigint, timestamptz, bigint, bytea, bytea),
    hospitality_private.seal_audit_log(boolean), hospitality_private.check_audit_log(uuid) FROM PUBLIC, anon, authenticated;

-- audit:export downloads the log. Owners have it; an owner can give it to someone else.
LOCK TABLE public.tenants, public.tenant_roles, public.tenant_permission_overrides IN SHARE ROW EXCLUSIVE MODE;
DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE 'audit:export' = ANY(permission_keys))
       OR EXISTS (SELECT 1 FROM public.tenant_permission_overrides WHERE permission_key = 'audit:export') THEN
        RAISE EXCEPTION 'Reconcile audit:export grants and overrides before activation';
    END IF;
END;
$guard$;
CREATE FUNCTION hospitality_private.grant_audit_export()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $grant$
BEGIN
    IF NEW.is_system AND NEW.role_key = 'owner' THEN
        NEW.permission_keys := ARRAY(SELECT DISTINCT unnest(NEW.permission_keys || ARRAY['audit:export']) ORDER BY 1);
    END IF;
    RETURN NEW;
END;
$grant$;
REVOKE EXECUTE ON FUNCTION hospitality_private.grant_audit_export() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER seed_audit_export BEFORE INSERT ON public.tenant_roles
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.grant_audit_export();
UPDATE public.tenant_roles
SET permission_keys = ARRAY(SELECT DISTINCT unnest(permission_keys || ARRAY['audit:export']) ORDER BY 1), revision = revision + 1
WHERE role_key = 'owner' AND is_system;

SELECT hospitality_private.seal_audit_log(true);
