-- Disposable schema gate; no hosted database changes.
DO $$
DECLARE
    relation_name text;
    client_role text;
BEGIN
    FOREACH relation_name IN ARRAY ARRAY['restaurant_customers','dining_session_customers'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                       WHERE n.nspname='public' AND c.relname=relation_name AND c.relrowsecurity) THEN
            RAISE EXCEPTION 'Missing customer relation or RLS: %', relation_name;
        END IF;
        FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
            IF has_table_privilege(client_role, 'public.' || relation_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
                RAISE EXCEPTION 'Unexpected direct customer access: % %', client_role, relation_name;
            END IF;
        END LOOP;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.dining_session_customers'::regclass
                   AND contype='f' AND confrelid='public.restaurant_customers'::regclass
                   AND cardinality(conkey)=2 AND cardinality(confkey)=2)
       OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.dining_session_customers'::regclass
                   AND contype='f' AND confrelid='public.dining_sessions'::regclass
                   AND cardinality(conkey)=3 AND cardinality(confkey)=3) THEN
        RAISE EXCEPTION 'Missing scoped customer/session foreign keys';
    END IF;
END $$;
