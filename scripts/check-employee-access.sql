-- Shows each staff PIN login, the outlets it is assigned to and what it may do THERE.
-- The ticket screen needs menu:read, orders:read and tables:read at the outlet, not only on the tenant.
-- Run in the Supabase SQL editor. No changes are made.
select p.employee_id, m.role, m.is_active,
       o.id as outlet_id, o.name as outlet_name, o.is_active as outlet_active,
       a.role_id is not null as has_outlet_role,
       hospitality_private.effective_permissions(m.id, o.id) as permissions_at_outlet
from hospitality_private.staff_pin p
join public.tenant_members m on m.id = p.member_id
left join public.staff_outlet_assignments a on a.member_id = m.id
left join public.outlets o on o.id = a.outlet_id
order by p.employee_id, o.name;
