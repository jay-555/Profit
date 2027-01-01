-- Moves orders that are open now, and were opened with one bill per KOT, to one bill for the whole table.
-- Run once, in the Supabase SQL editor, after the server that opens every new table with one bill is running.
--
-- An order is moved only when nothing on it was ever billed. If any KOT already has a bill, the order keeps the old way,
-- so issued invoices never change. Safe to run again. All or nothing.
--
-- The last result lists every order that was open with one bill per KOT, and whether it moved.
BEGIN;
SET LOCAL lock_timeout = '10s';

-- No KOT, bill or table change can land between the check and the move.
LOCK TABLE public.dining_sessions, public.restaurant_orders, public.restaurant_bills IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE one_bill_move ON COMMIT DROP AS
SELECT s.id, s.tenant_id, s.outlet_id,
  NOT EXISTS (SELECT FROM public.restaurant_bills b
    WHERE b.session_id = s.id OR b.order_id IN (SELECT o.id FROM public.restaurant_orders o WHERE o.session_id = s.id))
  AND NOT EXISTS (SELECT FROM public.restaurant_orders o WHERE o.session_id = s.id AND o.status = 'completed') AS movable
FROM public.dining_sessions s
WHERE s.closed_at IS NULL AND s.billing_mode = 'legacy';

-- The mode of an order is fixed by this trigger. It is off only inside this transaction.
ALTER TABLE public.dining_sessions DISABLE TRIGGER immutable_billing_mode;
UPDATE public.dining_sessions s SET billing_mode = 'session', billing_revision = s.billing_revision + 1
FROM one_bill_move m WHERE m.id = s.id AND m.movable;
ALTER TABLE public.dining_sessions ENABLE TRIGGER immutable_billing_mode;

CREATE TEMP TABLE one_bill_result ON COMMIT PRESERVE ROWS AS
SELECT coalesce((SELECT string_agg(d.label, ', ' ORDER BY d.label)
    FROM public.dining_session_table_assignments a JOIN public.dining_tables d ON d.id = a.table_id
    WHERE a.session_id = m.id AND a.released_at IS NULL), 'No table') AS table_name,
  CASE WHEN m.movable THEN 'Moved to one bill' ELSE 'Kept: a KOT is already billed' END AS result, m.id AS session_id
FROM one_bill_move m;
COMMIT;

SELECT * FROM one_bill_result ORDER BY table_name;
DROP TABLE one_bill_result;
