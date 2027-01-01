-- CHECK ONLY. Run after 2-clean-test-data.sql. Every row should say OK.
with recursive linked(oid) as (
  select c.oid from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname::text = any(array['guest_order_requests', 'guest_order_request_items',
    'dining_sessions', 'dining_session_table_assignments', 'dining_session_customers', 'dining_session_customer_events', 'waiter_opening_operations',
    'restaurant_orders', 'restaurant_order_items', 'restaurant_order_item_modifiers', 'restaurant_order_events', 'restaurant_order_item_cancellations', 'restaurant_order_first_item_receipts', 'restaurant_order_round_dispatch_receipts',
    'restaurant_kot_tickets', 'restaurant_kot_lines', 'restaurant_kot_events', 'restaurant_kot_print_jobs',
    'restaurant_bills', 'restaurant_bill_orders', 'restaurant_bill_lines', 'restaurant_bill_tax_components', 'restaurant_bill_events', 'restaurant_bill_payments', 'restaurant_payment_refunds', 'restaurant_bill_sequences', 'restaurant_due_collections', 'restaurant_financial_corrections',
    'session_bill_requests', 'session_bill_request_receipts', 'session_bill_splits', 'session_settlements',
    'customer_loyalty_entries',
    'restaurant_channel_orders', 'restaurant_channel_order_items', 'restaurant_channel_sync_log',
    'menu_availability_logs'])
  union
  select f.conrelid from pg_constraint f join linked l on f.confrelid = l.oid where f.contype = 'f'
), cleared as (
  select c.relname::text as table_name,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text::bigint as row_count
  from pg_class c
  where c.oid in (select oid from linked) and c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and not c.relispartition
)
select 'Test data removed' as check_name,
       case when sum(row_count) = 0 then 'OK' else 'NOT EMPTY: ' || string_agg(table_name, ', ') filter (where row_count > 0) end as result from cleared
union all
select 'All tables free', case when count(*) = 0 then 'OK' else count(*) || ' still occupied' end from public.live_dining_tables where status <> 'available'
union all
select 'Restaurants, outlets and staff kept', case when (select count(*) from public.tenants) > 0 and (select count(*) from public.outlets) > 0
  and (select count(*) from public.tenant_members) > 0 then 'OK' else 'MISSING' end
union all
select 'Menu and tables kept', case when (select count(*) from public.menu_items) > 0 and (select count(*) from public.dining_tables) > 0 then 'OK' else 'MISSING' end
union all
select 'Copy of removed data', case when to_regnamespace('clean_backup') is not null then 'OK' else 'NO COPY' end;
