-- REMOVES DATA FOR EVERY RESTAURANT IN THIS DATABASE. Keeps the master data: restaurants, outlets, staff and logins, roles,
-- tables and QR codes, menu, kitchen stations, taxes, coupons, customer tags, suppliers, stock items and recipes.
--
-- Do NOT run it once real bills have been issued. It deletes every bill and invoice numbers start again from 1.
--
-- BEFORE RUNNING
--   1. Run 1-check-before-clean.sql and read its result.
--   2. Stop the API, or make sure nobody is using the app.
--   3. Change v_confirm below to 'DELETE TEST DATA'. Until then the script stops and changes nothing.
--
-- It is one transaction: if anything fails, nothing is removed. A copy of every removed table is kept in the private
-- schema clean_backup. When you are happy with the result, remove the copy with: drop schema clean_backup cascade;
do $clean$
declare
  v_confirm          text    := 'NO';     -- <-- change to 'DELETE TEST DATA'
  v_remove_customers boolean := false;    -- <-- true also removes customers, their tag links and consent history
  v_reset_stock      boolean := false;    -- <-- true also removes stock history and sets every stock count to 0
  v_tables text[] := array['guest_order_requests', 'guest_order_request_items',
    'dining_sessions', 'dining_session_table_assignments', 'dining_session_customers', 'dining_session_customer_events', 'waiter_opening_operations',
    'restaurant_orders', 'restaurant_order_items', 'restaurant_order_item_modifiers', 'restaurant_order_events', 'restaurant_order_item_cancellations', 'restaurant_order_first_item_receipts', 'restaurant_order_round_dispatch_receipts',
    'restaurant_kot_tickets', 'restaurant_kot_lines', 'restaurant_kot_events', 'restaurant_kot_print_jobs',
    'restaurant_bills', 'restaurant_bill_orders', 'restaurant_bill_lines', 'restaurant_bill_tax_components', 'restaurant_bill_events', 'restaurant_bill_payments', 'restaurant_bill_sequences', 'restaurant_due_collections', 'restaurant_financial_corrections',
    'session_bill_requests', 'session_bill_request_receipts', 'session_bill_splits', 'session_settlements',
    'customer_loyalty_entries',
    'restaurant_channel_orders', 'restaurant_channel_order_items', 'restaurant_channel_sync_log',
    'menu_availability_logs'];
  v_name text;
  v_list text;
begin
  if v_confirm is distinct from 'DELETE TEST DATA' then
    raise exception 'Nothing was changed. Set v_confirm to DELETE TEST DATA at the top of this script to go on.';
  end if;
  if to_regnamespace('clean_backup') is not null then
    raise exception 'Nothing was changed. A copy from an earlier clean-up is still there. Remove it first: drop schema clean_backup cascade;';
  end if;
  set local lock_timeout = '10s';

  if v_remove_customers then
    v_tables := v_tables || array['restaurant_customers', 'customer_tag_links', 'customer_data_events'];
  end if;
  if v_reset_stock then
    v_tables := v_tables || array['inventory_movements'];
  end if;
  -- Some tables belong to optional updates, so only those this database has are used.
  select array_agg(n order by n) into v_tables from unnest(v_tables) n where to_regclass('public.' || n) is not null;

  -- One lock for all of them, so no order can slip in between the copy and the removal.
  select string_agg(format('public.%I', n), ', ') into v_list from unnest(v_tables) n;
  execute 'lock table ' || v_list || ' in access exclusive mode';

  create schema clean_backup;
  revoke all on schema clean_backup from public;
  foreach v_name in array v_tables loop
    execute format('create table clean_backup.%I as table public.%I', v_name, v_name);
  end loop;
  if v_reset_stock and to_regclass('public.outlet_inventory_balances') is not null then
    create table clean_backup.outlet_inventory_balances as table public.outlet_inventory_balances;
    update public.outlet_inventory_balances
       set quantity_on_hand = 0, version = version + 1, updated_at = now() where quantity_on_hand <> 0;
  end if;

  -- No CASCADE on purpose: if a table that is not on the list depends on these, this stops instead of emptying it.
  execute 'truncate table ' || v_list;

  -- Every table on the floor is free again.
  update public.live_dining_tables set status = 'available', version = version + 1, updated_at = now()
   where status <> 'available';
  raise notice 'Clean-up finished. Now run 3-verify-after-clean.sql.';
end
$clean$;
