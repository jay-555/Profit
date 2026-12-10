BEGIN;
INSERT INTO public.tenants(id,name,slug) VALUES ('10000000-0000-0000-0000-000000000987','Restaurant role fixture','restaurant-role-fixture');
DO $gate$
DECLARE t uuid;
BEGIN
 FOR t IN SELECT id FROM public.tenants LOOP
   IF (SELECT count(*) FROM public.tenant_roles WHERE tenant_id=t AND is_system AND role_key IN ('manager','cashier','waiter','kitchen_staff','accountant')) <> 5 THEN
     RAISE EXCEPTION 'Restaurant role seed incomplete';
   END IF;
   IF NOT EXISTS (SELECT 1 FROM public.tenant_roles WHERE tenant_id=t AND role_key='cashier' AND permission_keys @> ARRAY['billing:checkout','payments:collect','billing:read']) THEN
     RAISE EXCEPTION 'Cashier financial grants missing';
   END IF;
   IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE tenant_id=t AND role_key IN ('manager','cashier','waiter','kitchen_staff','accountant') AND permission_keys && ARRAY['tenant:manage','members:manage','roles:manage','payments:refund','discounts:apply']) THEN
     RAISE EXCEPTION 'Protected grant assigned to restaurant role';
   END IF;
   IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE tenant_id=t AND role_key IN ('manager','waiter','kitchen_staff','accountant') AND permission_keys && ARRAY['billing:checkout','payments:collect']) THEN
     RAISE EXCEPTION 'Unexpected financial grant';
   END IF;
 END LOOP;
END;
$gate$;
ROLLBACK;
