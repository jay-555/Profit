BEGIN READ ONLY;
DO $gate$
DECLARE item record; rel oid; client text;
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 FOR item IN SELECT * FROM (VALUES
 ('public','live_dining_tables'),('public','dining_sessions'),('public','dining_session_table_assignments'),
 ('public','staff_outlet_assignments'),('public','tenant_roles'),('public','tenant_permission_overrides'),('public','tenant_role_audit'),
 ('public','outlet_variant_overrides'),('public','outlet_modifier_overrides'),
 ('public','restaurant_orders'),('public','restaurant_order_items'),('public','restaurant_order_item_modifiers'),('public','restaurant_order_events'),
 ('public','restaurant_customers'),('public','dining_session_customers'),
 ('public','restaurant_kot_tickets'),('public','restaurant_kot_lines'),('public','restaurant_kot_events'),
 ('public','session_settlements'),('public','session_bill_request_receipts'),('public','restaurant_bill_orders'),('public','session_bill_requests'),
 ('public','restaurant_bills'),('public','restaurant_bill_lines'),('public','restaurant_bill_tax_components'),
 ('public','restaurant_bill_payments'),('public','restaurant_bill_events'),('public','restaurant_bill_sequences'),
 ('hospitality_private','staff_invitations'),('hospitality_private','staff_invitation_outlets'),('hospitality_private','staff_member_details')
 ) AS x(sch,tbl)
 LOOP
  rel:=to_regclass(format('%I.%I',item.sch,item.tbl));
  IF rel IS NULL OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=rel AND relkind IN ('r','p') AND relrowsecurity) THEN
   RAISE EXCEPTION 'Missing backend-only RLS relation: %.%',item.sch,item.tbl;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=rel) THEN RAISE EXCEPTION 'Unexpected policy on %.%',item.sch,item.tbl; END IF;
  FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
   IF has_table_privilege(client,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege(client,rel,'SELECT,INSERT,UPDATE,REFERENCES') THEN
    RAISE EXCEPTION 'Unexpected client access: % %.%',client,item.sch,item.tbl;
   END IF;
  END LOOP;
 END LOOP;
 FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF has_schema_privilege(client,'hospitality_private','CREATE') THEN RAISE EXCEPTION 'Unexpected private schema create privilege: %',client; END IF;
  IF has_function_privilege(client,'hospitality_private.add_owner_financial_permissions()','EXECUTE') OR has_function_privilege(client,'hospitality_private.effective_permissions(uuid)','EXECUTE') THEN RAISE EXCEPTION 'Internal permission function executable: %',client; END IF;
 END LOOP;
END $gate$;
ROLLBACK;
