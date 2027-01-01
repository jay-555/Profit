-- Run after applying the candidate on a disposable development database.
-- All fixture changes are rolled back. Requires an existing tenant.
BEGIN;
DO $$
DECLARE
    tenant uuid;
    oa uuid;
    ob uuid;
    aa uuid;
    ab uuid;
    ta uuid;
    violated text;
BEGIN
    SELECT id INTO tenant FROM public.tenants ORDER BY id LIMIT 1;
    IF tenant IS NULL THEN RAISE EXCEPTION 'Seed a development tenant first'; END IF;
    INSERT INTO public.outlets(tenant_id,name) VALUES(tenant,'Integrity test A') RETURNING id INTO oa;
    INSERT INTO public.outlets(tenant_id,name) VALUES(tenant,'Integrity test B') RETURNING id INTO ob;
    INSERT INTO public.dining_areas(outlet_id,name) VALUES(oa,'Hall') RETURNING id INTO aa;
    INSERT INTO public.dining_areas(outlet_id,name) VALUES(ob,'Hall') RETURNING id INTO ab;
    INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(oa,aa,'1',4) RETURNING id INTO ta;
    INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(ob,ab,'1',4);
    BEGIN
        INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(oa,ab,'2',4);
        RAISE EXCEPTION 'Expected cross-outlet insert rejection';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS violated = CONSTRAINT_NAME;
        IF violated <> 'fk_dining_tables_area_outlet' THEN RAISE; END IF;
    END;
    BEGIN
        UPDATE public.dining_tables SET area_id=ab WHERE id=ta;
        RAISE EXCEPTION 'Expected cross-outlet update rejection';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS violated = CONSTRAINT_NAME;
        IF violated <> 'fk_dining_tables_area_outlet' THEN RAISE; END IF;
    END;
    DELETE FROM public.dining_areas WHERE id=aa;
    IF EXISTS(SELECT 1 FROM public.dining_tables WHERE id=ta) THEN RAISE EXCEPTION 'Cascade failed'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.dining_tables WHERE outlet_id=ob AND area_id=ab) THEN RAISE EXCEPTION 'Other outlet affected'; END IF;
END $$;
ROLLBACK;
