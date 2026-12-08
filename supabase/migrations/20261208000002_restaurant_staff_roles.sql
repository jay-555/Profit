-- Activate manager, cashier, waiter, kitchen staff, and accountant.
-- Grants are the enforced subset of the design templates. Checkout, discounts,
-- refunds, and outlet financial reports stay off this migration.

CREATE OR REPLACE FUNCTION hospitality_private.seed_roles(target_tenant uuid)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
    INSERT INTO public.tenant_roles (tenant_id, role_key, label, is_system, permission_keys)
    VALUES
      (target_tenant, 'owner', 'Owner', true, ARRAY[
        'tenant:read', 'tenant:manage', 'members:read', 'members:manage', 'roles:read', 'roles:manage',
        'tables:read', 'tables:manage', 'orders:read', 'orders:create', 'orders:update', 'orders:cancel',
        'kot:read', 'kot:create', 'kot:update_status', 'billing:read',
        'properties:read', 'properties:manage', 'bookings:read', 'bookings:manage',
        'guests:read', 'guests:manage', 'menu:read', 'menu:manage', 'menu:toggle_availability', 'inventory:read', 'inventory:manage', 'reports:read']),
      (target_tenant, 'admin', 'Admin', true, ARRAY[
        'tenant:read', 'members:read', 'members:manage', 'roles:read',
        'properties:read', 'properties:manage', 'bookings:read', 'bookings:manage',
        'guests:read', 'guests:manage', 'menu:read', 'menu:manage', 'menu:toggle_availability', 'inventory:read', 'inventory:manage', 'reports:read']),
      (target_tenant, 'staff', 'Staff', true, ARRAY[
        'tenant:read', 'properties:read', 'bookings:read', 'bookings:manage', 'guests:read', 'guests:manage', 'menu:read', 'inventory:read']),
      (target_tenant, 'viewer', 'Viewer', true, ARRAY[
        'tenant:read', 'properties:read', 'bookings:read', 'guests:read', 'menu:read', 'inventory:read', 'reports:read']),
      (target_tenant, 'manager', 'Manager', true, ARRAY[
        'tenant:read', 'menu:read', 'tables:read', 'tables:manage',
        'orders:read', 'orders:create', 'orders:update', 'orders:cancel',
        'kot:read', 'kot:create', 'kot:update_status', 'billing:read',
        'inventory:read', 'inventory:manage']),
      (target_tenant, 'cashier', 'Cashier', true, ARRAY[
        'tenant:read', 'menu:read', 'tables:read', 'orders:read', 'billing:read']),
      (target_tenant, 'waiter', 'Waiter', true, ARRAY[
        'tenant:read', 'menu:read', 'tables:read', 'orders:read', 'orders:create', 'orders:update',
        'kot:read', 'kot:create']),
      (target_tenant, 'kitchen_staff', 'Kitchen Staff', true, ARRAY[
        'tenant:read', 'menu:read', 'kot:read', 'kot:update_status']),
      (target_tenant, 'accountant', 'Accountant', true, ARRAY[
        'tenant:read', 'billing:read'])
    ON CONFLICT (tenant_id, role_key) DO NOTHING;
$$;

SELECT hospitality_private.seed_roles(id) FROM public.tenants;
