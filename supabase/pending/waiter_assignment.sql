-- Rehearsal only. Apply after split_bills in one transaction.
-- A dining session may name the waiter or captain serving that visit. The bill can print that name
-- when receipt_show_waiter is on. Existing visits stay unassigned.

ALTER TABLE public.dining_sessions
  ADD COLUMN IF NOT EXISTS waiter_member_id uuid;

DO $fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.dining_sessions'::regclass AND conname = 'dining_sessions_waiter_member_id_fkey'
  ) THEN
    ALTER TABLE public.dining_sessions
      ADD CONSTRAINT dining_sessions_waiter_member_id_fkey
      FOREIGN KEY (waiter_member_id) REFERENCES public.tenant_members(id) ON DELETE SET NULL;
  END IF;
END
$fk$;

CREATE INDEX IF NOT EXISTS idx_dining_sessions_waiter
  ON public.dining_sessions(tenant_id, outlet_id, waiter_member_id)
  WHERE waiter_member_id IS NOT NULL;

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS receipt_show_waiter boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.dining_sessions.waiter_member_id IS 'Staff member serving this visit. Null when nobody is assigned.';
COMMENT ON COLUMN public.tenants.receipt_show_waiter IS 'When true, the assigned waiter prints on the customer bill and kitchen slip.';

-- Its alerts reach staff when the notifications update is already in.
DO $notify$
BEGIN
    IF to_regprocedure('hospitality_private.attach_notifications()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_notifications();
    END IF;
END;
$notify$;
