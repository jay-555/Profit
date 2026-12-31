-- Run once in the Supabase SQL editor.
-- The app no longer has a cleaning stage. This frees any table still marked 'cleaning'.
UPDATE public.live_dining_tables
   SET status = 'available', version = version + 1, updated_at = now()
 WHERE status = 'cleaning';
