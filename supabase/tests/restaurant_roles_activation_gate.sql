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
   IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE tenant_id=t AND role_key IN ('waiter','kitchen_staff','accountant') AND permission_keys && ARRAY['billing:checkout','payments:collect','billing:settle']) THEN
     RAISE EXCEPTION 'Unexpected financial grant';
   END IF;
 END LOOP;
END;
$gate$;
-- Exercise actual membership binding and effective grants, not just role rows.
INSERT INTO auth.users(id,email) VALUES
 ('20000000-0000-0000-0000-000000000987','restaurant-role-cashier@example.invalid'),
 ('20000000-0000-0000-0000-000000000988','restaurant-role-waiter@example.invalid');
INSERT INTO public.tenant_members(id,tenant_id,user_id,role) VALUES
 ('30000000-0000-0000-0000-000000000987','10000000-0000-0000-0000-000000000987','20000000-0000-0000-0000-000000000987','cashier'),
 ('30000000-0000-0000-0000-000000000988','10000000-0000-0000-0000-000000000987','20000000-0000-0000-0000-000000000988','waiter');
DO $membership$
DECLARE cashier uuid := '30000000-0000-0000-0000-000000000987';
        waiter uuid := '30000000-0000-0000-0000-000000000988';
BEGIN
 IF NOT hospitality_private.effective_permissions(cashier) @> ARRAY['billing:checkout','payments:collect'] THEN
   RAISE EXCEPTION 'Cashier membership failed to inherit grants';
 END IF;
 IF NOT hospitality_private.effective_permissions(waiter) @> ARRAY['orders:create','orders:update','kot:create']
    OR hospitality_private.effective_permissions(waiter) && ARRAY['billing:checkout','payments:collect'] THEN
   RAISE EXCEPTION 'Waiter membership grants incorrect';
 END IF;
 INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed) VALUES(cashier,'payments:collect',false);
 IF 'payments:collect' = ANY(hospitality_private.effective_permissions(cashier))
    OR NOT 'billing:checkout' = ANY(hospitality_private.effective_permissions(cashier)) THEN
   RAISE EXCEPTION 'Cashier permission revocation failed';
 END IF;
 UPDATE public.tenant_members SET role='accountant' WHERE id=waiter;
 IF hospitality_private.effective_permissions(waiter) && ARRAY['orders:create','orders:update','kot:create','payments:collect']
    OR NOT 'billing:read' = ANY(hospitality_private.effective_permissions(waiter)) THEN
   RAISE EXCEPTION 'Role reassignment retained obsolete grants';
 END IF;
END;
$membership$;
ROLLBACK;
