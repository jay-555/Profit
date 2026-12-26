-- Frees tables that are held open by a session with no orders (or only cancelled orders).
-- Safe by design: any session that has a live order, a KOT or a bill is left alone.
-- Run in the Supabase SQL editor. It shows what it closed. Nothing is deleted.
do $$
declare
  v_ids uuid[];
  v_closed int;
begin
  select coalesce(array_agg(s.id), '{}') into v_ids
  from public.dining_sessions s
  where s.closed_at is null
    and s.service_mode = 'dine_in'
    and not exists (select 1 from public.restaurant_orders o where o.session_id = s.id and o.status <> 'cancelled');

  update public.dining_session_table_assignments
     set released_at = now(), released_by = assigned_by
   where session_id = any(v_ids) and released_at is null;

  update public.live_dining_tables l
     set status = 'available', version = version + 1, updated_at = now()
   where l.status <> 'available'
     and not exists (select 1 from public.dining_session_table_assignments x
                      where x.table_id = l.table_id and x.released_at is null)
     and exists (select 1 from public.dining_sessions s
                  where s.table_id = l.table_id and s.id = any(v_ids));

  update public.dining_sessions set closed_at = now(), closed_by = opened_by
   where id = any(v_ids) and closed_at is null;
  get diagnostics v_closed = row_count;

  raise notice 'Closed % empty sessions and freed their tables.', v_closed;
end $$;

-- Check: tables with a session still open (these hold real orders).
select t.label, s.opened_at,
       (select count(*) from public.restaurant_orders o where o.session_id = s.id and o.status <> 'cancelled') as live_orders
from public.dining_sessions s
join public.dining_tables t on t.id = s.table_id
where s.closed_at is null
order by t.label;
