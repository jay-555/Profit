-- Disposable CI only. No persistent fixtures.
DO $$
DECLARE t uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 BEGIN
 INSERT INTO public.restaurant_bills(tenant_id,outlet_id,order_id,order_version,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by)
 VALUES(t,o,gen_random_uuid(),0,'INR','TEST',gen_random_uuid(),repeat('a',64),'test','{}','{}',100,0,0,100,0,0,99,t);
 RAISE EXCEPTION 'Incorrect bill total accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 INSERT INTO public.restaurant_bills(tenant_id,outlet_id,order_id,order_version,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by)
 VALUES(t,o,gen_random_uuid(),0,'INR','TEST',gen_random_uuid(),repeat('a',64),'test','{}','{}',100,0,0,100,0,0,100,t);
 RAISE EXCEPTION 'Missing scoped order accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
 INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by)
 VALUES(b,t,o,gen_random_uuid(),repeat('a',64),'cash',0,t);
 RAISE EXCEPTION 'Zero payment accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by)
 VALUES(b,t,o,gen_random_uuid(),repeat('a',64),'cash',100,t);
 RAISE EXCEPTION 'Missing scoped bill accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
