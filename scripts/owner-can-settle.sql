-- Lets the owner role close (settle) paid bills, for small restaurants where the owner is also the cashier.
-- Run in the Supabase SQL editor. Safe to run twice. To undo, see the last line.
update public.tenant_roles
   set permission_keys = array_append(permission_keys, 'billing:settle'), revision = revision + 1
 where role_key = 'owner' and is_system
   and not ('billing:settle' = any(permission_keys));

select tenant_id, role_key, 'billing:settle' = any(permission_keys) as can_settle
  from public.tenant_roles where role_key in ('owner','cashier') and is_system;

-- Undo: update public.tenant_roles set permission_keys = array_remove(permission_keys,'billing:settle'), revision = revision + 1 where role_key='owner' and is_system;
