DO $$
DECLARE t text; r text; p text; oid_table oid;
BEGIN
 FOREACH t IN ARRAY ARRAY['restaurant_bills','restaurant_bill_lines','restaurant_bill_tax_components','restaurant_bill_payments','restaurant_bill_events','restaurant_bill_sequences'] LOOP
  oid_table := to_regclass('public.'||t);
  IF oid_table IS NULL OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=oid_table AND relrowsecurity) THEN RAISE EXCEPTION 'Missing RLS: %',t; END IF;
  IF EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=oid_table) THEN RAISE EXCEPTION 'Unexpected policy: %',t; END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
   FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
    IF has_table_privilege(r,oid_table,p) THEN RAISE EXCEPTION 'Unexpected table grant: % % %',r,t,p; END IF;
   END LOOP;
   FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','REFERENCES'] LOOP
    IF has_any_column_privilege(r,oid_table,p) THEN RAISE EXCEPTION 'Unexpected column grant: % % %',r,t,p; END IF;
   END LOOP;
  END LOOP;
 END LOOP;
END $$;
