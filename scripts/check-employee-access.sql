-- Shows what one employee login can do and which outlets it is assigned to.
-- Change the employee id on the next line, then run in the Supabase SQL editor.
with e as (select 'EMP6DE9655079'::text as employee_id)
select m.id as member_id, m.role, m.is_active,
       hospitality_private.effective_permissions(m.id) as tenant_permissions,
       (select coalesce(array_agg(x.outlet_id), '{}') from public.staff_outlet_assignments x where x.member_id = m.id) as assigned_outlets
from hospitality_private.staff_pin p
join e on e.employee_id = p.employee_id
join public.tenant_members m on m.id = p.member_id;
