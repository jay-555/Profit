-- Run only against a disposable database after applying the order candidate.
BEGIN READ ONLY;
DO $$
DECLARE tbl text; r text; priv text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['restaurant_orders','restaurant_order_items','restaurant_order_item_modifiers','restaurant_order_events'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=tbl AND c.relrowsecurity) THEN
      RAISE EXCEPTION 'Missing order RLS: %',tbl;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=tbl) THEN
      RAISE EXCEPTION 'Unexpected order policy: %',tbl;
    END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      FOREACH priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
        IF has_table_privilege(r,'public.'||tbl,priv) THEN
          RAISE EXCEPTION 'Unexpected order grant: % % %',r,tbl,priv;
        END IF;
      END LOOP;
      FOREACH priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','REFERENCES'] LOOP
        IF has_any_column_privilege(r,'public.'||tbl,priv) THEN
          RAISE EXCEPTION 'Unexpected order column grant: % % %',r,tbl,priv;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;
ROLLBACK;
