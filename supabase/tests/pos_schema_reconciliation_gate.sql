-- Catalog-only contract check. Run after all disposable candidate stages.
BEGIN READ ONLY;
DO $gate$
DECLARE item record; rel oid; c record; expected_columns text[];
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN
   RAISE EXCEPTION 'Dedicated disposable database required';
 END IF;
 FOR item IN SELECT * FROM (VALUES
 ('public.dining_areas','uq_dining_areas_id_outlet','u',ARRAY['id','outlet_id']),
 ('public.dining_tables','fk_dining_tables_area_outlet','f',ARRAY['area_id','outlet_id']),
 ('public.outlets','uq_live_outlet_tenant','u',ARRAY['id','tenant_id']),
 ('public.dining_tables','uq_live_table_outlet','u',ARRAY['id','outlet_id']),
 ('public.dining_sessions','uq_dining_session_scope','u',ARRAY['id','outlet_id','tenant_id']),
 ('public.menu_item_variants','uq_variant_tenant_scope','u',ARRAY['id','tenant_id']),
 ('public.modifier_options','uq_modifier_option_tenant_scope','u',ARRAY['id','tenant_id']),
 ('public.restaurant_order_items','uq_kot_order_item_scope','u',ARRAY['id','order_id','outlet_id','tenant_id']),
 ('public.restaurant_bill_payments','bill_payment_version_unique','u',ARRAY['bill_id','resulting_bill_version']),
 ('public.restaurant_bill_payments','bill_payment_event_fk','f',ARRAY['bill_id','tenant_id','outlet_id','resulting_bill_version','operation_id','audit_event_type','recorded_by'])
 ) AS x(table_name,constraint_name,kind,cols)
 LOOP
  rel := to_regclass(item.table_name);
  SELECT p.*, ARRAY(SELECT a.attname::text FROM unnest(p.conkey) WITH ORDINALITY k(attnum,n)
   JOIN pg_attribute a ON a.attrelid=p.conrelid AND a.attnum=k.attnum ORDER BY k.n) AS actual_columns
  INTO c FROM pg_constraint p WHERE p.conrelid=rel AND p.conname=item.constraint_name;
  IF NOT FOUND OR c.contype::text<>item.kind OR NOT c.convalidated OR c.actual_columns IS DISTINCT FROM item.cols THEN
   RAISE EXCEPTION 'Missing or incompatible constraint: %.%',item.table_name,item.constraint_name;
  END IF;
  IF item.constraint_name='fk_dining_tables_area_outlet' AND
    (c.confrelid IS DISTINCT FROM 'public.dining_areas'::regclass::oid OR c.confdeltype<>'c'
     OR c.confkey IS DISTINCT FROM ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id'),(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='outlet_id')]) THEN
   RAISE EXCEPTION 'Incompatible dining area foreign key';
  END IF;
  IF item.constraint_name='bill_payment_event_fk' AND
    (c.confrelid IS DISTINCT FROM 'public.restaurant_bill_events'::regclass::oid OR NOT c.condeferrable OR NOT c.condeferred OR c.confdeltype<>'r') THEN
   RAISE EXCEPTION 'Incompatible payment audit reference';
  END IF;
 END LOOP;
 IF to_regclass('public.uq_dining_session_open_table') IS NOT NULL THEN
  RAISE EXCEPTION 'Legacy dining index remains after assignment cutover';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('public.uq_active_dining_table_assignment')
 AND i.indrelid='public.dining_session_table_assignments'::regclass AND i.indisunique AND i.indisvalid AND i.indisready
 AND i.indnkeyatts=1 AND i.indnatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='table_id'
 AND pg_get_expr(i.indpred,i.indrelid)='(released_at IS NULL)') THEN
  RAISE EXCEPTION 'Assignment uniqueness missing or incompatible';
 END IF;
 FOR item IN SELECT * FROM (VALUES
 ('cash_tendered_minor',false,'bigint'),('cash_change_minor',true,'bigint'),
 ('resulting_bill_version',true,'bigint'),('remaining_minor',true,'bigint'),('audit_event_type',true,'text')
 ) AS x(column_name,required,data_type)
 LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='public.restaurant_bill_payments'::regclass AND a.attname=item.column_name
   AND a.attnum>0 AND NOT a.attisdropped AND a.attnotnull=item.required AND format_type(a.atttypid,a.atttypmod)=item.data_type) THEN
   RAISE EXCEPTION 'Payment column incompatible: %',item.column_name;
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.tenant_members'::regclass AND conname='chk_tenant_members_role') THEN
  RAISE EXCEPTION 'Superseded fixed-role constraint present';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.tenant_roles'::regclass AND tgname='add_owner_financial_permissions' AND NOT tgisinternal AND tgenabled IN ('O','A')) THEN
  RAISE EXCEPTION 'Owner financial permission trigger missing';
 END IF;
END $gate$;
ROLLBACK;
