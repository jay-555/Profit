-- QA only. Cancels the orders on the tables listed below, closes their sessions and frees the tables.
-- Edit the list on the next line. Do NOT list a table with real, unpaid customers or a printed bill.
do $$
declare
  v_labels text[] := array['5','6'];   -- <-- tables to reset
  v_sessions uuid[];
begin
  select coalesce(array_agg(s.id), '{}') into v_sessions
  from public.dining_sessions s join public.dining_tables t on t.id = s.table_id
  where s.closed_at is null and s.billing_mode = 'legacy' and t.label = any(v_labels)
    and not exists (select 1 from public.restaurant_bills b where b.order_id in (select id from public.restaurant_orders where session_id = s.id));

  update public.restaurant_orders set status = 'cancelled'
   where session_id = any(v_sessions) and status <> 'cancelled';
  update public.dining_session_table_assignments set released_at = now(), released_by = assigned_by
   where session_id = any(v_sessions) and released_at is null;
  update public.live_dining_tables l set status = 'available', version = version + 1, updated_at = now()
   where exists (select 1 from public.dining_sessions s where s.table_id = l.table_id and s.id = any(v_sessions));
  update public.dining_sessions set closed_at = now(), closed_by = opened_by
   where id = any(v_sessions) and closed_at is null;
  raise notice 'Reset % session(s).', coalesce(array_length(v_sessions,1),0);
end $$;

select t.label, coalesce(l.status,'available') as status
from public.dining_tables t left join public.live_dining_tables l on l.table_id = t.id
order by t.label;
