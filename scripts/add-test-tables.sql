-- Adds three free tables (T-1, T-2, T-3) to the first outlet area, for trying the one-bill flow.
-- Run in the Supabase SQL editor. Safe to run twice (skips labels that already exist).
insert into public.dining_tables (outlet_id, area_id, label, seats)
select a.outlet_id, a.id, l.label, 4
from (select * from public.dining_areas where id = (select id from public.dining_areas where outlet_id = '03525872-580f-4b39-96e0-011f4ea34dc9' order by created_at limit 1)) a
cross join (values ('T-1'),('T-2'),('T-3')) l(label)
where not exists (select 1 from public.dining_tables t where t.outlet_id = a.outlet_id and t.label = l.label);

select t.label, l.status from public.dining_tables t
left join public.live_dining_tables l on l.table_id = t.id
where t.outlet_id = '03525872-580f-4b39-96e0-011f4ea34dc9' and t.label like 'T-%';
