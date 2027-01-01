-- One activity log for every restaurant and for the platform. Run as one transaction, before the app that goes with it.
-- Entries are only ever added. Nobody can switch this off, change an entry or remove one from inside the app.
-- Never written here: PINs, passwords, sign-in tokens, or a customer's name, phone or email.
CREATE TABLE hospitality_private.audit_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- When it happened, and when it was written. They differ only for history copied in from before this log.
    at timestamptz NOT NULL DEFAULT now(),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    category text NOT NULL CHECK (category IN ('sign_in', 'team', 'customers', 'platform', 'log')),
    action text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),
    -- No foreign keys: an entry outlives the restaurant, outlet or person it is about, so names are kept as they were.
    tenant_id uuid,
    tenant_name text,
    outlet_id uuid,
    outlet_name text,
    -- "database" is a change made straight in the database, by someone the app cannot name.
    actor_kind text NOT NULL CHECK (actor_kind IN ('member', 'platform', 'database')),
    actor_id uuid,
    actor_name text,
    actor_role text,
    -- The staff member it was done to, or the role or till it was done to (a name only).
    subject_id uuid,
    subject_name text,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    reason text,
    device text,
    -- The record this was copied from, so nothing is copied twice.
    source text UNIQUE,
    imported boolean NOT NULL DEFAULT false
);
CREATE INDEX idx_audit_event_at ON hospitality_private.audit_event (at DESC, id DESC);
CREATE INDEX idx_audit_event_tenant ON hospitality_private.audit_event (tenant_id, at DESC, id DESC);
CREATE INDEX idx_audit_event_outlet ON hospitality_private.audit_event (outlet_id, at DESC, id DESC) WHERE outlet_id IS NOT NULL;
CREATE INDEX idx_audit_event_actor ON hospitality_private.audit_event (actor_id, at DESC, id DESC);
CREATE INDEX idx_audit_event_subject ON hospitality_private.audit_event (subject_id, at DESC, id DESC) WHERE subject_id IS NOT NULL;
ALTER TABLE hospitality_private.audit_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hospitality_private.audit_event FROM PUBLIC, anon, authenticated;

CREATE FUNCTION hospitality_private.refuse_history_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    RAISE EXCEPTION '% keeps history and cannot be changed', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER audit_event_is_append_only BEFORE UPDATE OR DELETE ON hospitality_private.audit_event
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.refuse_history_change();
CREATE TRIGGER audit_event_is_never_emptied BEFORE TRUNCATE ON hospitality_private.audit_event
    FOR EACH STATEMENT EXECUTE FUNCTION hospitality_private.refuse_history_change();
-- ALWAYS, so replication mode does not skip them.
ALTER TABLE hospitality_private.audit_event ENABLE ALWAYS TRIGGER audit_event_is_append_only;
ALTER TABLE hospitality_private.audit_event ENABLE ALWAYS TRIGGER audit_event_is_never_emptied;

-- The older histories stay for the screens that read them. Their rows still go with a removed person or restaurant,
-- which is why the copy above is the one that counts, but nobody rewrites them.
CREATE TRIGGER role_audit_is_not_rewritten BEFORE UPDATE ON public.tenant_role_audit
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.refuse_history_change();
CREATE TRIGGER sign_in_event_is_not_rewritten BEFORE UPDATE ON hospitality_private.sign_in_event
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.refuse_history_change();

CREATE FUNCTION hospitality_private.person_name(person uuid, target_tenant uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT COALESCE(
        (SELECT NULLIF(p.full_name, '') FROM public.profiles p WHERE p.id = person),
        (SELECT s.employee_id FROM public.tenant_members m JOIN hospitality_private.staff_pin s ON s.member_id = m.id
          WHERE m.user_id = person AND m.tenant_id = target_tenant),
        (SELECT NULLIF(p.email, '') FROM public.profiles p WHERE p.id = person),
        (SELECT NULLIF(u.email, '') FROM auth.users u WHERE u.id = person));
$$;

-- Someone who works at one outlet was at that one.
CREATE FUNCTION hospitality_private.only_outlet(target_member uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT (array_agg(a.outlet_id))[1] FROM public.staff_outlet_assignments a WHERE a.member_id = target_member HAVING count(*) = 1;
$$;

-- The one way in. It fills in the names as they are at this moment.
CREATE FUNCTION hospitality_private.write_audit(
    p_category text, p_action text, p_tenant uuid, p_outlet uuid, p_actor_kind text, p_actor uuid,
    p_subject uuid DEFAULT NULL, p_subject_name text DEFAULT NULL, p_details jsonb DEFAULT '{}'::jsonb, p_reason text DEFAULT NULL,
    p_device text DEFAULT NULL, p_at timestamptz DEFAULT now(), p_source text DEFAULT NULL, p_imported boolean DEFAULT false)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
    INSERT INTO hospitality_private.audit_event (category, action, tenant_id, tenant_name, outlet_id, outlet_name, actor_kind,
        actor_id, actor_name, actor_role, subject_id, subject_name, details, reason, device, at, source, imported)
    SELECT p_category, p_action, p_tenant, (SELECT t.name FROM public.tenants t WHERE t.id = p_tenant),
        p_outlet, (SELECT o.name FROM public.outlets o WHERE o.id = p_outlet AND o.tenant_id = p_tenant),
        p_actor_kind, p_actor, hospitality_private.person_name(p_actor, p_tenant),
        -- Today's role would be a guess for history copied in.
        CASE WHEN p_actor_kind = 'member' AND NOT p_imported THEN
            (SELECT m.role FROM public.tenant_members m WHERE m.tenant_id = p_tenant AND m.user_id = p_actor) END,
        p_subject, COALESCE(p_subject_name, hospitality_private.person_name(p_subject, p_tenant)),
        COALESCE(p_details, '{}'::jsonb), NULLIF(btrim(p_reason), ''), NULLIF(p_device, ''), p_at, p_source, p_imported
    ON CONFLICT (source) DO NOTHING;
$$;

-- Team, role, PIN and till changes, and the Super Admin's access changes.
CREATE FUNCTION hospitality_private.audit_team_change(entry public.tenant_role_audit, from_before boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    by_platform boolean := entry.action LIKE 'platform.%';
    target_id uuid := substring(entry.target FROM '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$')::uuid;
    member uuid;
    person uuid;
    outlet uuid := substring(entry.details->>'outletId' FROM '^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$')::uuid;
BEGIN
    -- Steps the app takes to deliver an invitation, not something a person did.
    IF entry.action LIKE 'employee.invitation_delivery_%' THEN
        RETURN;
    END IF;
    IF entry.target LIKE 'user:%' THEN
        person := target_id;
    ELSIF entry.action LIKE 'member.%' OR entry.action IN ('employee.details_updated', 'employee.outlets_updated') THEN
        member := target_id;
        -- A removed member is already gone, so the app names the person in the details.
        person := COALESCE((SELECT m.user_id FROM public.tenant_members m WHERE m.id = member), (entry.details->>'userId')::uuid);
        outlet := COALESCE(outlet, hospitality_private.only_outlet(member));
    ELSIF entry.action = 'employee.invitation_accepted' THEN
        person := entry.actor_id;
    END IF;
    PERFORM hospitality_private.write_audit(
        CASE WHEN by_platform THEN 'platform' ELSE 'team' END, entry.action, entry.tenant_id, outlet,
        CASE WHEN by_platform THEN 'platform' ELSE 'member' END, entry.actor_id, person,
        CASE WHEN person IS NULL THEN COALESCE(entry.details->>'label', entry.details->>'Label', entry.details->>'name') END,
        entry.details - 'reason', entry.details->>'reason', NULL, entry.created_at, 'team:' || entry.id, from_before);
END;
$$;

CREATE FUNCTION hospitality_private.audit_sign_in(entry hospitality_private.sign_in_event, from_before boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    person uuid := (SELECT m.user_id FROM public.tenant_members m WHERE m.id = entry.member_id);
BEGIN
    PERFORM hospitality_private.write_audit('sign_in', 'sign_in.' || entry.kind, entry.tenant_id, entry.outlet_id, 'member', person, person,
        NULL, jsonb_build_object('method', entry.method), NULL, entry.device, entry.at, 'sign_in:' || entry.id, from_before);
END;
$$;

CREATE FUNCTION hospitality_private.audit_new_team_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM hospitality_private.audit_team_change(NEW, false);
    RETURN NULL;
END;
$$;
CREATE TRIGGER copy_to_audit_log AFTER INSERT ON public.tenant_role_audit
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_new_team_change();

CREATE FUNCTION hospitality_private.audit_new_sign_in()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM hospitality_private.audit_sign_in(NEW, false);
    RETURN NULL;
END;
$$;
CREATE TRIGGER copy_to_audit_log AFTER INSERT ON hospitality_private.sign_in_event
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_new_sign_in();

-- Exports, erasures and consent changes. The customer is a reference, never a name or a number.
CREATE FUNCTION hospitality_private.audit_new_customer_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM hospitality_private.write_audit('customers', 'customer.' || NEW.action, NEW.tenant_id, NULL, 'member', NEW.actor, NULL, NULL,
        NEW.detail || jsonb_strip_nulls(jsonb_build_object('customerId', NEW.customer_id)), NULL, NULL, NEW.at, 'customer:' || NEW.id, false);
    RETURN NULL;
END;
$$;

-- Customer consent is a separate update, so this runs from here or from that one, whichever comes second.
CREATE FUNCTION hospitality_private.attach_customer_audit()
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF to_regclass('public.customer_data_events') IS NULL OR EXISTS (SELECT FROM pg_catalog.pg_trigger
        WHERE tgrelid = to_regclass('public.customer_data_events') AND tgname = 'copy_to_audit_log') THEN
        RETURN;
    END IF;
    CREATE TRIGGER copy_to_audit_log AFTER INSERT ON public.customer_data_events
        FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_new_customer_event();
    PERFORM hospitality_private.write_audit('customers', 'customer.' || e.action, e.tenant_id, NULL, 'member', e.actor, NULL, NULL,
        e.detail || jsonb_strip_nulls(jsonb_build_object('customerId', e.customer_id)), NULL, NULL, e.at, 'customer:' || e.id, true)
    FROM (SELECT * FROM public.customer_data_events ORDER BY at, id) e;
END;
$$;

-- Who is acting: the app says so for its own changes, the sign-in token does for direct ones, and otherwise nobody can tell.
CREATE FUNCTION hospitality_private.acting_user()
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT COALESCE(NULLIF(current_setting('app.actor', true), '')::uuid, auth.uid());
$$;
CREATE FUNCTION hospitality_private.acting_kind(actor uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT CASE WHEN actor IS NULL THEN 'database'
        WHEN EXISTS (SELECT FROM public.platform_admins p WHERE p.user_id = actor) THEN 'platform' ELSE 'member' END;
$$;

-- Restaurants registered, switched on or off, or removed.
CREATE FUNCTION hospitality_private.audit_restaurant_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    actor uuid := hospitality_private.acting_user();
    restaurant public.tenants := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.is_active IS NOT DISTINCT FROM OLD.is_active THEN
        RETURN NULL;
    END IF;
    PERFORM hospitality_private.write_audit('platform',
        CASE WHEN TG_OP = 'INSERT' THEN 'restaurant.registered' WHEN TG_OP = 'DELETE' THEN 'restaurant.removed'
             WHEN NEW.is_active THEN 'restaurant.enabled' ELSE 'restaurant.disabled' END,
        restaurant.id, NULL, hospitality_private.acting_kind(actor), actor, NULL, restaurant.name);
    RETURN NULL;
END;
$$;
CREATE TRIGGER write_to_audit_log AFTER INSERT OR UPDATE OF is_active OR DELETE ON public.tenants
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_restaurant_change();

-- Super Admins are added and removed in the database, not in the app, which makes this worth seeing.
CREATE FUNCTION hospitality_private.audit_super_admin_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    actor uuid := hospitality_private.acting_user();
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        PERFORM hospitality_private.write_audit('platform', 'super_admin.removed', NULL, NULL, hospitality_private.acting_kind(actor), actor, OLD.user_id);
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        PERFORM hospitality_private.write_audit('platform', 'super_admin.added', NULL, NULL, hospitality_private.acting_kind(actor), actor, NEW.user_id);
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER write_to_audit_log AFTER INSERT OR UPDATE OF user_id OR DELETE ON public.platform_admins
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_super_admin_change();

-- Bring in what the older histories already hold.
SELECT hospitality_private.audit_team_change(a, true) FROM (SELECT * FROM public.tenant_role_audit ORDER BY id) a;
SELECT hospitality_private.audit_sign_in(e, true) FROM (SELECT * FROM hospitality_private.sign_in_event ORDER BY id) e;
SELECT hospitality_private.attach_customer_audit();

DO $$
DECLARE routine regprocedure;
BEGIN
    FOR routine IN SELECT p.oid FROM pg_catalog.pg_proc p WHERE p.pronamespace = 'hospitality_private'::regnamespace
        AND p.proname IN ('refuse_history_change', 'person_name', 'only_outlet', 'write_audit', 'audit_team_change', 'audit_sign_in',
            'audit_new_team_change', 'audit_new_sign_in', 'audit_new_customer_event', 'attach_customer_audit', 'acting_user', 'acting_kind',
            'audit_restaurant_change', 'audit_super_admin_change') LOOP
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', routine);
    END LOOP;
END;
$$;

-- audit:read opens the activity log. Owners and admins have it; an owner can give it to another role, which then sees only
-- the outlets it works at. Run once: a grant stored earlier under this name is never switched on by surprise.
LOCK TABLE public.tenants, public.tenant_roles, public.tenant_permission_overrides IN SHARE ROW EXCLUSIVE MODE;
DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE 'audit:read' = ANY(permission_keys))
       OR EXISTS (SELECT 1 FROM public.tenant_permission_overrides WHERE permission_key = 'audit:read') THEN
        RAISE EXCEPTION 'Reconcile audit:read grants and overrides before activation';
    END IF;
END;
$guard$;
CREATE FUNCTION hospitality_private.grant_audit_read()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $grant$
BEGIN
    IF NEW.is_system AND NEW.role_key IN ('owner', 'admin') THEN
        NEW.permission_keys := ARRAY(SELECT DISTINCT unnest(NEW.permission_keys || ARRAY['audit:read']) ORDER BY 1);
    END IF;
    RETURN NEW;
END;
$grant$;
REVOKE EXECUTE ON FUNCTION hospitality_private.grant_audit_read() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER seed_audit_read BEFORE INSERT ON public.tenant_roles
    FOR EACH ROW EXECUTE FUNCTION hospitality_private.grant_audit_read();
UPDATE public.tenant_roles
SET permission_keys = ARRAY(SELECT DISTINCT unnest(permission_keys || ARRAY['audit:read']) ORDER BY 1), revision = revision + 1
WHERE role_key IN ('owner', 'admin') AND is_system;
