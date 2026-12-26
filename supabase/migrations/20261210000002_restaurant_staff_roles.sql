-- Activate restaurant roles after the financial permission guard has run.
-- Refuse pre-existing custom/system role collisions rather than silently promoting them.
LOCK TABLE public.tenants, public.tenant_roles IN SHARE ROW EXCLUSIVE MODE;
DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM public.tenant_roles WHERE role_key IN
        ('manager','cashier','waiter','kitchen_staff','accountant')) THEN
        RAISE EXCEPTION 'Restaurant role keys require explicit reconciliation before activation';
    END IF;
END;
$guard$;

CREATE FUNCTION hospitality_private.seed_restaurant_roles(target_tenant uuid)
RETURNS void LANGUAGE sql SET search_path = '' AS $seed$
    INSERT INTO public.tenant_roles (tenant_id, role_key, label, is_system, permission_keys)
    VALUES
      (target_tenant, 'manager', 'Manager', true, ARRAY[
        'tenant:read', 'menu:read', 'tables:read', 'tables:manage',
        'orders:read', 'orders:create', 'orders:update', 'orders:cancel',
        'kot:read', 'kot:create', 'kot:update_status', 'billing:read',
        'inventory:read', 'inventory:manage']),
      (target_tenant, 'cashier', 'Cashier', true, ARRAY[
        'tenant:read', 'menu:read', 'tables:read', 'orders:read', 'billing:read', 'billing:checkout', 'payments:collect']),
      (target_tenant, 'waiter', 'Waiter', true, ARRAY[
        'tenant:read', 'menu:read', 'tables:read', 'orders:read', 'orders:create', 'orders:update',
        'kot:read', 'kot:create']),
      (target_tenant, 'kitchen_staff', 'Kitchen Staff', true, ARRAY[
        'tenant:read', 'menu:read', 'kot:read', 'kot:update_status']),
      (target_tenant, 'accountant', 'Accountant', true, ARRAY[
        'tenant:read', 'billing:read'])
    ON CONFLICT (tenant_id, role_key) DO NOTHING;
$seed$;
REVOKE EXECUTE ON FUNCTION hospitality_private.seed_restaurant_roles(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION hospitality_private.seed_restaurant_roles_for_new_tenant()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $trigger$
BEGIN
    PERFORM hospitality_private.seed_restaurant_roles(NEW.id);
    RETURN NEW;
END;
$trigger$;
REVOKE EXECUTE ON FUNCTION hospitality_private.seed_restaurant_roles_for_new_tenant() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER seed_restaurant_roles_for_new_tenant
AFTER INSERT ON public.tenants FOR EACH ROW
EXECUTE FUNCTION hospitality_private.seed_restaurant_roles_for_new_tenant();

SELECT hospitality_private.seed_restaurant_roles(id) FROM public.tenants;
