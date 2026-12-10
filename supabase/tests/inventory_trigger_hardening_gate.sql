DO $gate$
DECLARE client text; fn oid:=to_regprocedure('public.prevent_inventory_movements_mutation()');
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 IF fn IS NULL OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=fn AND NOT prosecdef AND 'search_path=""'=ANY(proconfig)) THEN RAISE EXCEPTION 'Inventory trigger hardening missing'; END IF;
 FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF has_function_privilege(client,fn,'EXECUTE') THEN RAISE EXCEPTION 'Inventory trigger executable: %',client; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.inventory_movements'::regclass AND tgfoid=fn AND tgname='trg_inventory_movements_append_only' AND tgenabled IN ('O','A')) THEN RAISE EXCEPTION 'Append-only trigger missing'; END IF;
END $gate$;
CREATE TEMP TABLE append_only_probe(id integer PRIMARY KEY) ON COMMIT DROP;
INSERT INTO append_only_probe VALUES(1);
CREATE TRIGGER append_only_probe_guard BEFORE UPDATE OR DELETE ON append_only_probe FOR EACH ROW EXECUTE FUNCTION public.prevent_inventory_movements_mutation();
DO $probe$
BEGIN
 BEGIN
  UPDATE append_only_probe SET id=2;
  RAISE EXCEPTION 'Mutation accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
  DELETE FROM append_only_probe;
  RAISE EXCEPTION 'Deletion accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 IF (SELECT count(*) FROM append_only_probe WHERE id=1)<>1 THEN RAISE EXCEPTION 'Probe changed'; END IF;
END $probe$;
