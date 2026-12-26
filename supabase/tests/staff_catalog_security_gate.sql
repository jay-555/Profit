BEGIN READ ONLY;
DO $$
DECLARE
    t text;
    r text;
    rel regclass;
BEGIN
    FOREACH t IN ARRAY ARRAY['staff_outlet_assignments','outlet_variant_overrides','outlet_modifier_overrides']
    LOOP
        rel := to_regclass('public.' || t);
        IF rel IS NULL THEN RAISE EXCEPTION 'Missing dependency %', t; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=rel AND relrowsecurity)
        THEN RAISE EXCEPTION 'RLS disabled on %', t; END IF;
        IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid=rel)
        THEN RAISE EXCEPTION 'Unexpected client policy on %', t; END IF;
        FOREACH r IN ARRAY ARRAY['anon','authenticated']
        LOOP
            IF has_table_privilege(r,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
               OR has_any_column_privilege(r,rel,'SELECT,INSERT,UPDATE,REFERENCES')
            THEN RAISE EXCEPTION 'Unexpected effective privilege for % on %',r,t; END IF;
        END LOOP;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['anon','authenticated']
    LOOP
        IF has_table_privilege(r,'public.tenant_members','INSERT,UPDATE,DELETE,TRUNCATE')
           OR has_any_column_privilege(r,'public.tenant_members','INSERT,UPDATE')
        THEN RAISE EXCEPTION 'Membership mutation privileges remain for %',r; END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM public.menu_item_variants v JOIN public.menu_items m ON m.id=v.menu_item_id WHERE v.tenant_id IS DISTINCT FROM m.tenant_id)
       OR EXISTS (SELECT 1 FROM public.modifier_options v JOIN public.modifier_groups g ON g.id=v.modifier_group_id WHERE v.tenant_id IS DISTINCT FROM g.tenant_id)
    THEN RAISE EXCEPTION 'Catalog parent tenant mismatch'; END IF;
END $$;
ROLLBACK;
