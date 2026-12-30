-- Test only: run on the disposable rehearsal database after other_payment_and_tips.sql, never on a real project.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
 IF EXISTS(SELECT FROM public.tenants WHERE payment_other IS DISTINCT FROM true) THEN RAISE EXCEPTION 'Other must start switched on'; END IF;
 IF EXISTS(SELECT FROM public.restaurant_bill_payments WHERE payment_note IS NOT NULL) THEN RAISE EXCEPTION 'Existing payments changed'; END IF;
 IF has_column_privilege('anon','public.restaurant_bill_payments','payment_note','SELECT')
  OR has_column_privilege('authenticated','public.restaurant_bill_payments','payment_note','SELECT') THEN
  RAISE EXCEPTION 'Payment notes exposed to the Data API';
 END IF;
END $guard$;
-- The checks are copied with the table, so they can be tried without a bill.
CREATE TEMP TABLE payment_fixture (LIKE public.restaurant_bill_payments INCLUDING ALL);
CREATE FUNCTION pg_temp.try_pay(how text, tip bigint, note text, tender bigint DEFAULT NULL, customer uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO payment_fixture(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,
  resulting_bill_version,remaining_minor,tip_minor,payment_note,due_customer_id)
 VALUES(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),repeat('a',64),how,10000,gen_random_uuid(),tender,
  COALESCE(tender-10000-tip,0),1,0,tip,note,customer);
 RETURN true;
EXCEPTION WHEN check_violation THEN RETURN false;
END $$;
DO $test$
DECLARE how text;
BEGIN
 FOREACH how IN ARRAY ARRAY['upi','debit_card','credit_card'] LOOP
  IF NOT pg_temp.try_pay(how,0,NULL) OR NOT pg_temp.try_pay(how,500,NULL) THEN RAISE EXCEPTION '% tip refused',how; END IF;
  IF pg_temp.try_pay(how,-1,NULL) THEN RAISE EXCEPTION 'Negative % tip accepted',how; END IF;
  IF pg_temp.try_pay(how,0,'Wallet') THEN RAISE EXCEPTION 'Note accepted on %',how; END IF;
 END LOOP;
 IF NOT pg_temp.try_pay('other',0,'Paytm wallet') OR NOT pg_temp.try_pay('other',500,'Voucher') THEN RAISE EXCEPTION 'Other refused'; END IF;
 IF pg_temp.try_pay('other',0,NULL) OR pg_temp.try_pay('other',0,'') OR pg_temp.try_pay('other',0,'  ')
  OR pg_temp.try_pay('other',0,' Wallet') OR pg_temp.try_pay('other',0,repeat('x',41)) THEN RAISE EXCEPTION 'Other accepted without a proper note'; END IF;
 IF pg_temp.try_pay('other',0,'Wallet',10000) THEN RAISE EXCEPTION 'Cash received accepted on Other'; END IF;
 -- Cash and due keep their rules.
 IF NOT pg_temp.try_pay('cash',500,NULL,11000) OR pg_temp.try_pay('cash',2000,NULL,11000) THEN RAISE EXCEPTION 'Cash tip rule changed'; END IF;
 IF NOT pg_temp.try_pay('due',0,NULL,NULL,gen_random_uuid()) OR pg_temp.try_pay('due',100,NULL,NULL,gen_random_uuid()) THEN RAISE EXCEPTION 'Due rule changed'; END IF;
 IF pg_temp.try_pay('cheque',0,NULL) THEN RAISE EXCEPTION 'Unknown method accepted'; END IF;
END $test$;
ROLLBACK;
