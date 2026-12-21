-- Rehearsal only. Apply after session_billing (and service_corrections) in one transaction.
-- Takeaway: a dining session with no table, identified by a per-outlet token that restarts each day (IST).
-- Orders, kitchen tickets and bills already reference the session, so they work unchanged.
ALTER TABLE public.dining_sessions
 ALTER COLUMN table_id DROP NOT NULL,
 ADD COLUMN service_mode text NOT NULL DEFAULT 'dine_in' CHECK (service_mode IN ('dine_in','takeaway')),
 ADD COLUMN token_number integer,
 ADD COLUMN service_date date,
 ADD COLUMN opening_operation_id uuid;

ALTER TABLE public.dining_sessions ADD CONSTRAINT dining_session_service_shape CHECK (
 (service_mode='dine_in' AND table_id IS NOT NULL AND token_number IS NULL AND service_date IS NULL AND opening_operation_id IS NULL)
 OR (service_mode='takeaway' AND table_id IS NULL AND token_number IS NOT NULL AND token_number BETWEEN 1 AND 9999
     AND service_date IS NOT NULL AND opening_operation_id IS NOT NULL)
);

-- One token per outlet per service day, and one session per retried opening request.
CREATE UNIQUE INDEX uq_takeaway_token_per_day ON public.dining_sessions(tenant_id,outlet_id,service_date,token_number)
 WHERE service_mode='takeaway';
CREATE UNIQUE INDEX uq_takeaway_opening_operation ON public.dining_sessions(tenant_id,outlet_id,opened_by,opening_operation_id)
 WHERE service_mode='takeaway';
CREATE INDEX idx_takeaway_open ON public.dining_sessions(tenant_id,outlet_id,opened_at)
 WHERE service_mode='takeaway' AND closed_at IS NULL;

-- Service identity never changes after opening.
CREATE FUNCTION public.protect_dining_service_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Dining service identity is immutable' USING ERRCODE='23514';
END $$;
CREATE TRIGGER immutable_dining_service_identity BEFORE UPDATE ON public.dining_sessions
 FOR EACH ROW WHEN (OLD.service_mode IS DISTINCT FROM NEW.service_mode
  OR OLD.token_number IS DISTINCT FROM NEW.token_number
  OR OLD.service_date IS DISTINCT FROM NEW.service_date
  OR OLD.opening_operation_id IS DISTINCT FROM NEW.opening_operation_id
  OR (OLD.service_mode='takeaway' AND NEW.table_id IS NOT NULL))
 EXECUTE FUNCTION public.protect_dining_service_identity();

-- Takeaway sessions never hold a table.
CREATE FUNCTION public.reject_takeaway_table_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.dining_sessions s WHERE s.id=NEW.session_id AND s.service_mode='takeaway') THEN
  RAISE EXCEPTION 'Takeaway sessions cannot be assigned a table' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reject_takeaway_table_assignment BEFORE INSERT OR UPDATE OF session_id ON public.dining_session_table_assignments
 FOR EACH ROW EXECUTE FUNCTION public.reject_takeaway_table_assignment();

REVOKE ALL ON FUNCTION public.protect_dining_service_identity(), public.reject_takeaway_table_assignment() FROM PUBLIC, anon, authenticated;
