-- Shows what each member can do, so a missing permission on the waiter login is easy to spot.
-- Run in the Supabase SQL editor.
select m.user_id, r.role_key, r.permission_keys,
       ('menu:read' = any(r.permission_keys))   as menu_read,
       ('tables:read' = any(r.permission_keys)) as tables_read,
       ('orders:read' = any(r.permission_keys)) as orders_read,
       ('kot:create' = any(r.permission_keys))  as kot_create
from public.tenant_members m
join public.tenant_roles r on r.id = m.role_id
order by r.role_key;
