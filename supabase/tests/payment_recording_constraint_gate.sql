-- Disposable CI only. Test constraints on isolated temporary copy, then check actual FK and grants.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.restaurant_bill_payments'::regclass AND conname='bill_payment_event_fk' AND convalidated AND condeferrable AND condeferred) THEN RAISE EXCEPTION 'Missing validated deferred payment audit FK'; END IF;
END $guard$;
CREATE TEMP TABLE payment_constraint_fixture (LIKE public.restaurant_bill_payments INCLUDING ALL);
DO $test$
DECLARE b uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); op uuid:=gen_random_uuid();
BEGIN
 INSERT INTO payment_constraint_fixture(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
 VALUES(b,t,o,op,repeat('a',64),'cash',100,a,150,50,1,0);
 INSERT INTO payment_constraint_fixture(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
 VALUES(b,t,o,gen_random_uuid(),repeat('b',64),'upi',100,a,NULL,0,2,0);
 BEGIN
 UPDATE payment_constraint_fixture SET cash_tendered_minor=NULL WHERE operation_id=op;
 RAISE EXCEPTION 'Missing cash tender accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 UPDATE payment_constraint_fixture SET cash_change_minor=49 WHERE operation_id=op;
 RAISE EXCEPTION 'Incorrect change accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 UPDATE payment_constraint_fixture SET cash_tendered_minor=99,cash_change_minor=-1 WHERE operation_id=op;
 RAISE EXCEPTION 'Insufficient tender accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 UPDATE payment_constraint_fixture SET cash_tendered_minor=100 WHERE method='upi';
 RAISE EXCEPTION 'Noncash tender accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 UPDATE payment_constraint_fixture SET resulting_bill_version=0 WHERE operation_id=op;
 RAISE EXCEPTION 'Invalid bill version accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 UPDATE payment_constraint_fixture SET remaining_minor=-1 WHERE operation_id=op;
 RAISE EXCEPTION 'Negative balance accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 UPDATE payment_constraint_fixture SET resulting_bill_version=1 WHERE method='upi';
 RAISE EXCEPTION 'Duplicate bill version accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
END $test$;
ROLLBACK;
