-- Disposable rehearsal gate for sales_returns.sql. Runs in one transaction and rolls back.
BEGIN;
DO $$
DECLARE
 t uuid; o uuid; actor uuid; approver uuid:=gen_random_uuid(); visit uuid; ord uuid; item uuid; req uuid; invoice uuid; line uuid; other_line uuid; ret uuid; n integer;
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 SELECT id INTO t FROM public.tenants ORDER BY id LIMIT 1;
 SELECT id INTO actor FROM auth.users ORDER BY id LIMIT 1;
 IF t IS NULL OR actor IS NULL THEN RAISE EXCEPTION 'Seed a development tenant and user first'; END IF;
 INSERT INTO public.outlets(tenant_id,name) VALUES(t,'Return gate') RETURNING id INTO o;
 FOR n IN 1..2 LOOP
  other_line:=line;
  INSERT INTO public.dining_sessions(tenant_id,outlet_id,guest_count,opened_by,billing_mode,service_mode,token_number,service_date,opening_operation_id)
  VALUES(t,o,1,actor,'session','takeaway',n,DATE '2026-12-25',gen_random_uuid()) RETURNING id INTO visit;
  INSERT INTO public.restaurant_orders(tenant_id,outlet_id,session_id,status,created_by) VALUES(t,o,visit,'confirmed',actor) RETURNING id INTO ord;
  INSERT INTO public.restaurant_order_items(order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
  VALUES(ord,t,o,gen_random_uuid(),'Tea','exempt',1,2) RETURNING id INTO item;
  INSERT INTO public.session_bill_requests(tenant_id,outlet_id,session_id,operation_id,requested_by,revision)
  VALUES(t,o,visit,gen_random_uuid(),actor,'one') RETURNING id INTO req;
  INSERT INTO public.restaurant_bills(tenant_id,outlet_id,session_id,request_id,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,
   subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by)
  VALUES(t,o,visit,req,'INR','RETURN-GATE-'||n,gen_random_uuid(),repeat('a',64),'fixture','{}','{}',200,0,0,200,0,0,200,actor) RETURNING id INTO invoice;
  INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,
   item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
  VALUES(invoice,ord,item,t,o,'Tea','[]',2,100,0,200,0,0,true,0,200,0,200,'exclusive','exempt') RETURNING id INTO line;
 END LOOP;
 -- The person who asks cannot approve.
 BEGIN
  INSERT INTO public.restaurant_sales_returns(id,tenant_id,outlet_id,bill_id,credit_note_number,reason_code,refund_method,taxable_minor,tax_minor,rounding_minor,total_minor,requested_by,approved_by,operation_id,request_hash)
  VALUES(gen_random_uuid(),t,o,invoice,'CN/GATE/000009','wrong_dish','cash',100,0,0,100,actor,actor,gen_random_uuid(),repeat('a',64));
  RAISE EXCEPTION 'Own return approved' USING ERRCODE='P0002';
 EXCEPTION WHEN check_violation THEN NULL; END;
 FOR n IN 1..3 LOOP
  INSERT INTO public.restaurant_sales_returns(id,tenant_id,outlet_id,bill_id,credit_note_number,reason_code,refund_method,taxable_minor,tax_minor,rounding_minor,total_minor,requested_by,approved_by,operation_id,request_hash)
  VALUES(gen_random_uuid(),t,o,invoice,'CN/GATE/00000'||n,'wrong_dish','cash',100,0,0,100,actor,approver,gen_random_uuid(),repeat('a',64)) RETURNING id INTO ret;
  BEGIN
   INSERT INTO public.restaurant_sales_return_lines(return_id,bill_line_id,item_name,quantity,taxable_minor,tax_minor,total_minor,tax_components)
   VALUES(ret,line,'Tea',1,100,0,100,'[]');
   IF n=3 THEN RAISE EXCEPTION 'Third of two teas returned' USING ERRCODE='P0002'; END IF;
  EXCEPTION WHEN check_violation THEN IF n<3 THEN RAISE; END IF; END;
 END LOOP;
 BEGIN
  INSERT INTO public.restaurant_sales_return_lines(return_id,bill_line_id,item_name,quantity,taxable_minor,tax_minor,total_minor,tax_components)
  VALUES(ret,other_line,'Tea',1,100,0,100,'[]');
  RAISE EXCEPTION 'Dish from another bill returned' USING ERRCODE='P0002';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE public.restaurant_sales_returns SET total_minor=1,taxable_minor=1 WHERE id=ret;
  RAISE EXCEPTION 'Credit note edited' USING ERRCODE='P0002';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  DELETE FROM public.restaurant_sales_return_lines WHERE bill_line_id=line;
  RAISE EXCEPTION 'Credit note line removed' USING ERRCODE='P0002';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated']) AS r(name), unnest(ARRAY['restaurant_sales_returns','restaurant_sales_return_lines','restaurant_sales_return_refunds']) AS x(name)
   WHERE has_table_privilege(r.name,'public.'||x.name,'SELECT')) THEN
  RAISE EXCEPTION 'Sales returns exposed to the Data API';
 END IF;
END $$;
ROLLBACK;
