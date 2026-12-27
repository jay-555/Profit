-- Discounts, refunds, voids, free items, dues, split bills, cancellations, reprints and table moves join the activity log.
-- Run as one transaction after 20261231000002_audit_settings_and_menu.sql. It works with the app version before it too: these
-- tables already say who acted. An ordinary order, bill or payment writes nothing here; it has its own history.
-- Never written here: a customer's name, phone or address.
ALTER TABLE hospitality_private.audit_event
    DROP CONSTRAINT audit_event_category_check,
    ADD CONSTRAINT audit_event_category_check
        CHECK (category IN ('sign_in', 'team', 'customers', 'menu', 'settings', 'money', 'orders', 'platform', 'log'));

-- The second person on an entry: who asked for, or who approved. A restaurant is not told who on the platform team it was.
CREATE FUNCTION hospitality_private.audit_other_person(person uuid, target_tenant uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT CASE WHEN hospitality_private.acting_kind(person) = 'platform' THEN 'Platform team'
        ELSE hospitality_private.person_name(person, target_tenant) END WHERE person IS NOT NULL;
$$;

-- Where the food was going: "Table 4, 5", "Takeaway 12" or "Delivery 3".
CREATE FUNCTION hospitality_private.audit_visit_place(visit uuid)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
    session jsonb := (SELECT to_jsonb(s) FROM public.dining_sessions s WHERE s.id = visit);
BEGIN
    IF session->>'service_mode' IN ('takeaway', 'delivery') THEN
        RETURN concat_ws(' ', initcap(session->>'service_mode'), session->>'token_number');
    END IF;
    RETURN (SELECT 'Table ' || string_agg(DISTINCT t.label, ', ')
        FROM public.dining_session_table_assignments a JOIN public.dining_tables t ON t.id = a.table_id
        WHERE a.session_id = visit AND (a.released_at IS NULL OR a.released_at >= (session->>'closed_at')::timestamptz));
END;
$$;

-- One row of a money or order table, as an entry. "before" is the row as it was, or null for a new one.
CREATE FUNCTION hospitality_private.audit_money_event(source_table text, saved jsonb, before jsonb, from_before boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    restaurant uuid := (saved->>'tenant_id')::uuid;
    category text := 'money';
    what text;
    who uuid;
    label text;
    why text;
    happened timestamptz;
    facts jsonb := '{}';
    invoice jsonb;
    visit uuid;
BEGIN
    CASE source_table
    WHEN 'restaurant_bills' THEN
        -- The bills of a split share the discount of the bill they came from, which has its own entry.
        IF saved->>'split_role' = 'child' THEN
            RETURN;
        END IF;
        what := 'bill.discounted';
        who := (saved->>'issued_by')::uuid;
        happened := (saved->>'issued_at')::timestamptz;
        label := saved->>'bill_number';
        invoice := saved->'policy_snapshot'->'SessionInvoice';
        why := invoice->'Discount'->>'Reason';
        facts := jsonb_build_object('discountMinor', saved->'discount_minor', 'subtotalMinor', saved->'subtotal_minor', 'totalMinor', saved->'total_minor',
            'discountBps', CASE WHEN invoice->'Discount'->>'Kind' = '1' THEN invoice->'Discount'->'Value' END,
            'coupon', invoice->'CouponCode', 'customerTag', invoice->'CustomerTagName', 'pointsUsed', invoice->'PointsUsed');
    WHEN 'restaurant_financial_corrections' THEN
        label := concat_ws(' · ', (SELECT b.bill_number FROM public.restaurant_bills b WHERE b.id = (saved->>'bill_id')::uuid),
            (SELECT i.item_name FROM public.restaurant_order_items i WHERE i.id = (saved->>'order_item_id')::uuid));
        why := saved->>'reason';
        facts := jsonb_build_object('amountMinor', saved->'amount_minor');
        IF before IS NULL THEN
            what := (saved->>'kind') || '.requested';
            who := (saved->>'requested_by')::uuid;
            happened := (saved->>'created_at')::timestamptz;
        ELSIF before->>'status' = 'pending' AND saved->>'status' = 'approved' THEN
            what := (saved->>'kind') || '.approved';
            who := (saved->>'approved_by')::uuid;
            happened := (saved->>'approved_at')::timestamptz;
            facts := facts || jsonb_build_object('requestedBy', hospitality_private.audit_other_person((saved->>'requested_by')::uuid, restaurant));
        ELSE
            RETURN;
        END IF;
    WHEN 'restaurant_payment_refunds' THEN
        IF before->>'state' = saved->>'state' THEN
            RETURN;
        END IF;
        what := 'refund.' || CASE saved->>'state' WHEN 'processed' THEN 'paid' WHEN 'submitted' THEN 'sent' ELSE 'needs_review' END;
        who := (saved->>'actor')::uuid;
        happened := CASE WHEN before IS NULL THEN (saved->>'created_at')::timestamptz ELSE now() END;
        label := (SELECT b.bill_number FROM public.restaurant_bill_payments p JOIN public.restaurant_bills b ON b.id = p.bill_id
            WHERE p.id = (saved->>'payment_id')::uuid);
        facts := jsonb_build_object('amountMinor', saved->'amount', 'reference', saved->'reference');
        -- One refund can be sent and later paid, so the state is part of what makes the entry unique.
        saved := saved || jsonb_build_object('id', (saved->>'correction_id'));
    WHEN 'restaurant_payment_attempts' THEN
        what := 'payment.rejected';
        who := (saved->>'verified_by')::uuid;
        happened := (saved->>'resolved_at')::timestamptz;
        label := (SELECT b.bill_number FROM public.restaurant_bills b WHERE b.id = (saved->>'bill_id')::uuid);
        why := saved->>'reference';
        facts := jsonb_build_object('amountMinor', saved->'amount', 'paymentMethod', saved->'method');
    WHEN 'restaurant_bill_payments' THEN
        what := 'due.given';
        who := (saved->>'recorded_by')::uuid;
        happened := (saved->>'recorded_at')::timestamptz;
        label := (SELECT b.bill_number FROM public.restaurant_bills b WHERE b.id = (saved->>'bill_id')::uuid);
        facts := jsonb_build_object('amountMinor', saved->'amount_minor', 'customerId', saved->'due_customer_id');
    WHEN 'restaurant_due_collections' THEN
        what := 'due.collected';
        who := (saved->>'collected_by')::uuid;
        happened := (saved->>'collected_at')::timestamptz;
        SELECT b.bill_number, jsonb_build_object('amountMinor', saved->'amount_minor', 'paymentMethod', saved->'method', 'customerId', p.due_customer_id)
        INTO label, facts FROM public.restaurant_bill_payments p JOIN public.restaurant_bills b ON b.id = p.bill_id
        WHERE p.id = (saved->>'due_payment_id')::uuid;
    WHEN 'session_bill_splits' THEN
        label := (SELECT b.bill_number FROM public.restaurant_bills b WHERE b.id = (saved->>'parent_bill_id')::uuid);
        facts := jsonb_build_object('bills', saved->'bill_count', 'splitBy', saved->'kind');
        IF before IS NULL THEN
            what := 'bill.split';
            who := (saved->>'actor_id')::uuid;
            happened := (saved->>'created_at')::timestamptz;
        ELSE
            -- The split does not keep who undid it, so the app says.
            what := 'bill.split_undone';
            who := hospitality_private.acting_user();
            happened := (saved->>'undone_at')::timestamptz;
        END IF;
    WHEN 'restaurant_order_item_cancellations' THEN
        category := 'orders';
        what := 'item.cancelled';
        who := (saved->>'requested_by')::uuid;
        happened := (saved->>'created_at')::timestamptz;
        why := concat_ws(': ', replace(saved->>'reason_code', '_', ' '), NULLIF(btrim(saved->>'note'), ''));
        SELECT concat_ws(' · ', i.item_name, i.variant_name), o.session_id, jsonb_build_object('quantity', saved->'quantity', 'quantityBefore', saved->'quantity_before',
            'valueMinor', (100 * (saved->>'quantity')::int * (i.unit_price + COALESCE((SELECT sum(m.unit_price) FROM public.restaurant_order_item_modifiers m
                WHERE m.order_item_id = i.id), 0)))::bigint)
        INTO label, visit, facts
        FROM public.restaurant_order_items i JOIN public.restaurant_orders o ON o.id = i.order_id WHERE i.id = (saved->>'order_item_id')::uuid;
        facts := facts || jsonb_build_object('kitchen', saved->'kitchen_status', 'stillCharged', saved->>'outcome' = 'charge',
            'place', hospitality_private.audit_visit_place(visit),
            -- Someone who may cancel on their own is saved as their own approver.
            'approvedBy', CASE WHEN saved->>'approved_by' <> saved->>'requested_by'
                THEN hospitality_private.audit_other_person((saved->>'approved_by')::uuid, restaurant) END);
    WHEN 'restaurant_order_events' THEN
        category := 'orders';
        what := 'order.cancelled';
        who := (saved->>'actor_id')::uuid;
        happened := (saved->>'occurred_at')::timestamptz;
        why := saved->>'reason';
        SELECT o.session_id INTO visit FROM public.restaurant_orders o WHERE o.id = (saved->>'order_id')::uuid;
        label := hospitality_private.audit_visit_place(visit);
        facts := jsonb_build_object('items', (SELECT string_agg(i.quantity || ' × ' || i.item_name, ', ' ORDER BY i.item_name, i.id)
            FROM public.restaurant_order_items i WHERE i.order_id = (saved->>'order_id')::uuid));
    WHEN 'restaurant_kot_print_jobs' THEN
        category := 'orders';
        what := 'kitchen_ticket.reprinted';
        who := (saved->>'created_by')::uuid;
        happened := (saved->>'created_at')::timestamptz;
        -- The first slip of a ticket is not a reprint, and neither is another try after the printer failed.
        IF saved->>'kind' = 'cancelled' OR NOT EXISTS (SELECT FROM public.restaurant_kot_print_jobs j WHERE j.ticket_id = (saved->>'ticket_id')::uuid
            AND j.id <> (saved->>'id')::uuid AND j.status <> 'failed' AND to_jsonb(j)->>'kind' IS DISTINCT FROM 'cancelled'
            AND (j.created_at, j.id) < (happened, (saved->>'id')::uuid)) THEN
            RETURN;
        END IF;
        SELECT o.session_id, jsonb_build_object('station', t.station_name) INTO visit, facts
        FROM public.restaurant_kot_tickets t JOIN public.restaurant_orders o ON o.id = t.order_id WHERE t.id = (saved->>'ticket_id')::uuid;
        label := hospitality_private.audit_visit_place(visit);
    WHEN 'guest_order_requests' THEN
        category := 'orders';
        what := 'guest_order.declined';
        who := (saved->>'decided_by')::uuid;
        happened := (saved->>'decided_at')::timestamptz;
        label := 'Table ' || (saved->>'table_label');
        why := saved->>'decline_reason';
        facts := jsonb_build_object('valueMinor', (100 * (saved->>'expected_subtotal')::numeric)::bigint);
    WHEN 'restaurant_channel_orders' THEN
        category := 'orders';
        what := 'online_order.rejected';
        -- The order does not keep who rejected it, so the app says.
        who := hospitality_private.acting_user();
        happened := (saved->>'rejected_at')::timestamptz;
        label := concat_ws(' ', initcap(saved->>'channel'), saved->>'external_order_id');
        why := saved->>'reject_reason';
    END CASE;

    -- Copied from before this log, with nobody to name.
    IF from_before AND who IS NULL THEN
        RETURN;
    END IF;
    PERFORM hospitality_private.write_audit(category, what, restaurant, (saved->>'outlet_id')::uuid, hospitality_private.acting_kind(who), who,
        NULL, label, jsonb_strip_nulls(facts), why, NULL, happened, concat_ws(':', source_table, saved->>'id', what), from_before);
END;
$$;

CREATE FUNCTION hospitality_private.audit_new_money_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM hospitality_private.audit_money_event(TG_TABLE_NAME, to_jsonb(NEW), CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END, false);
    RETURN NULL;
END;
$$;

-- The app never edits an amount or removes a bill or a payment once it is saved, so either one is somebody working in the
-- database. GST rules ask for a log of every entry edited or deleted.
CREATE FUNCTION hospitality_private.audit_money_edited()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    kept text[] := ARRAY['bill_number', 'issued_at', 'subtotal_minor', 'discount_minor', 'service_minor', 'taxable_minor', 'tax_minor', 'rounding_minor',
        'total_minor', 'amount_minor', 'tip_minor', 'method', 'recorded_at', 'collected_at', 'kind', 'reason', 'item_name', 'quantity', 'unit_minor'];
    before jsonb := (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(OLD)) WHERE key = ANY(kept));
    after jsonb := (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(NEW)) WHERE key = ANY(kept));
    differences jsonb := hospitality_private.audit_differences(before, after);
    actor uuid := hospitality_private.acting_user();
    bill uuid := CASE TG_TABLE_NAME WHEN 'restaurant_bills' THEN (to_jsonb(NEW)->>'id')::uuid
        WHEN 'restaurant_due_collections' THEN (SELECT p.bill_id FROM public.restaurant_bill_payments p WHERE p.id = (to_jsonb(NEW)->>'due_payment_id')::uuid)
        ELSE (to_jsonb(NEW)->>'bill_id')::uuid END;
BEGIN
    IF differences <> '{}'::jsonb THEN
        PERFORM hospitality_private.write_audit('money', TG_ARGV[0] || '.edited', NEW.tenant_id, NEW.outlet_id, hospitality_private.acting_kind(actor), actor,
            NULL, (SELECT b.bill_number FROM public.restaurant_bills b WHERE b.id = bill), jsonb_build_object('changes', differences));
    END IF;
    RETURN NULL;
END;
$$;

-- One entry for each outlet however many rows go, because a clean-up can remove thousands at once.
CREATE FUNCTION hospitality_private.audit_money_removed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    actor uuid := hospitality_private.acting_user();
    gone record;
BEGIN
    FOR gone IN EXECUTE format($query$
        SELECT r.tenant_id, r.outlet_id, count(*) AS rows, sum(COALESCE((to_jsonb(r)->>'total_minor')::bigint, (to_jsonb(r)->>'amount_minor')::bigint))::bigint AS amount,
            (array_agg(to_jsonb(r)->>'bill_number' ORDER BY to_jsonb(r)->>'bill_number'))[1:20] AS numbers
        FROM %s r GROUP BY 1, 2 ORDER BY 1, 2
        $query$, CASE TG_OP WHEN 'TRUNCATE' THEN TG_RELID::regclass::text ELSE 'removed_rows' END)
    LOOP
        PERFORM hospitality_private.write_audit('money', TG_ARGV[0] || '.removed', gone.tenant_id, gone.outlet_id, hospitality_private.acting_kind(actor), actor,
            NULL, NULLIF(array_to_string(gone.numbers, ', '), ''), jsonb_build_object('count', gone.rows, 'amountMinor', gone.amount));
    END LOOP;
    RETURN NULL;
END;
$$;

-- Tables joined, moved or freed during a visit. Seating guests and closing the visit are everyday steps and write nothing.
CREATE FUNCTION hospitality_private.audit_table_move()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    moved_from text;
    others text;
    label text := (SELECT t.label FROM public.dining_tables t WHERE t.id = NEW.table_id);
    who uuid := COALESCE(NEW.released_by, NEW.assigned_by);
BEGIN
    IF EXISTS (SELECT FROM public.dining_sessions s WHERE s.id = NEW.session_id
        AND (s.closed_at IS NOT NULL OR (TG_OP = 'INSERT' AND s.opened_at = NEW.assigned_at))) THEN
        RETURN NULL;
    END IF;
    SELECT string_agg(t.label, ', ' ORDER BY t.label) FILTER (WHERE a.released_at IS NOT NULL),
           string_agg(t.label, ', ' ORDER BY t.label) FILTER (WHERE a.released_at IS NULL)
    INTO moved_from, others
    FROM public.dining_session_table_assignments a JOIN public.dining_tables t ON t.id = a.table_id
    -- Rows of one save carry the same time, which is how a move is told from a join.
    WHERE a.session_id = NEW.session_id AND a.table_id <> NEW.table_id AND (a.released_at IS NULL OR a.released_at = now());
    IF TG_OP = 'INSERT' AND moved_from IS NOT NULL THEN
        PERFORM hospitality_private.write_audit('orders', 'table.moved', NEW.tenant_id, NEW.outlet_id, hospitality_private.acting_kind(who), who, NULL,
            moved_from || ' to ' || label);
    ELSIF TG_OP = 'INSERT' AND others IS NOT NULL THEN
        PERFORM hospitality_private.write_audit('orders', 'table.joined', NEW.tenant_id, NEW.outlet_id, hospitality_private.acting_kind(who), who, NULL,
            label || ' with ' || others);
    ELSIF TG_OP = 'UPDATE' AND NOT EXISTS (SELECT FROM public.dining_session_table_assignments a WHERE a.session_id = NEW.session_id AND a.assigned_at = now()) THEN
        PERFORM hospitality_private.write_audit('orders', 'table.freed', NEW.tenant_id, NEW.outlet_id, hospitality_private.acting_kind(who), who, NULL,
            label, jsonb_strip_nulls(jsonb_build_object('stillSeatedAt', others)));
    END IF;
    RETURN NULL;
END;
$$;

-- These tables come from separate updates, so this runs from here and again from those. Safe to repeat.
CREATE FUNCTION hospitality_private.attach_money_audit()
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $attach$
DECLARE
    watched record;
    target regclass;
BEGIN
    -- "past" picks the rows to copy in from before this log, where they say who acted. The WHEN keeps ordinary sales from running anything here.
    FOR watched IN SELECT * FROM (VALUES
        ('restaurant_bills', 'write_money_to_audit_log', 'INSERT', 'NEW.discount_minor > 0', 'discount_minor > 0'),
        ('restaurant_financial_corrections', 'write_money_to_audit_log', 'INSERT OR UPDATE OF status', NULL, 'true'),
        ('restaurant_payment_refunds', 'write_money_to_audit_log', 'INSERT OR UPDATE OF state', NULL, 'true'),
        ('restaurant_payment_attempts', 'write_money_to_audit_log', 'UPDATE OF status', $$NEW.status = 'rejected' AND OLD.status <> 'rejected' AND NEW.verified_by IS NOT NULL$$, $$status = 'rejected'$$),
        ('restaurant_bill_payments', 'write_money_to_audit_log', 'INSERT', $$NEW.method = 'due'$$, $$method = 'due'$$),
        ('restaurant_due_collections', 'write_money_to_audit_log', 'INSERT', NULL, 'true'),
        ('session_bill_splits', 'write_money_to_audit_log', 'INSERT', NULL, 'true'),
        ('session_bill_splits', 'write_undo_to_audit_log', 'UPDATE OF undone_at', 'OLD.undone_at IS NULL AND NEW.undone_at IS NOT NULL', NULL),
        ('restaurant_order_item_cancellations', 'write_money_to_audit_log', 'INSERT', NULL, 'true'),
        ('restaurant_order_events', 'write_money_to_audit_log', 'INSERT', $$NEW.event_type = 'cancelled'$$, $$event_type = 'cancelled'$$),
        ('restaurant_kot_print_jobs', 'write_money_to_audit_log', 'INSERT', NULL, 'true'),
        ('guest_order_requests', 'write_money_to_audit_log', 'UPDATE OF status', $$NEW.status = 'declined' AND OLD.status <> 'declined'$$, $$status = 'declined'$$),
        ('restaurant_channel_orders', 'write_money_to_audit_log', 'UPDATE OF status', $$NEW.status = 'rejected' AND OLD.status <> 'rejected'$$, NULL)
    ) AS w(table_name, trigger_name, events, only_when, past) LOOP
        target := to_regclass('public.' || watched.table_name);
        CONTINUE WHEN target IS NULL OR EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid = target AND tgname = watched.trigger_name);
        EXECUTE format('CREATE TRIGGER %I AFTER %s ON %s FOR EACH ROW %s EXECUTE FUNCTION hospitality_private.audit_new_money_event()',
            watched.trigger_name, watched.events, target, COALESCE('WHEN (' || watched.only_when || ')', ''));
        IF watched.table_name = 'restaurant_financial_corrections' THEN
            PERFORM hospitality_private.audit_money_event(watched.table_name, to_jsonb(c), step.before, true)
            FROM public.restaurant_financial_corrections c CROSS JOIN (VALUES (NULL::jsonb), ('{"status": "pending"}'::jsonb)) AS step(before);
        ELSIF watched.past IS NOT NULL THEN
            EXECUTE format('SELECT hospitality_private.audit_money_event(%L, to_jsonb(r), NULL, true) FROM (SELECT * FROM %s WHERE %s) r',
                watched.table_name, target, watched.past);
        END IF;
    END LOOP;

    FOR watched IN SELECT * FROM (VALUES
        ('restaurant_bills', 'bill', 'bill_number, issued_at, subtotal_minor, discount_minor, service_minor, taxable_minor, tax_minor, rounding_minor, total_minor'),
        ('restaurant_bill_lines', 'bill_item', 'item_name, quantity, unit_minor, taxable_minor, tax_minor, total_minor'),
        ('restaurant_bill_payments', 'payment', 'amount_minor, method, recorded_at'),
        ('restaurant_due_collections', 'due_collection', 'amount_minor, method, collected_at'),
        ('restaurant_financial_corrections', 'correction', 'amount_minor, kind, reason')
    ) AS w(table_name, thing, amounts) LOOP
        target := to_regclass('public.' || watched.table_name);
        CONTINUE WHEN target IS NULL OR EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid = target AND tgname = 'write_edits_to_audit_log');
        EXECUTE format('CREATE TRIGGER write_edits_to_audit_log AFTER UPDATE OF %s ON %s FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_money_edited(%L)',
            watched.amounts, target, watched.thing);
        -- A bill's items only go with the bill.
        CONTINUE WHEN watched.thing = 'bill_item';
        EXECUTE format('CREATE TRIGGER write_removals_to_audit_log AFTER DELETE ON %s REFERENCING OLD TABLE AS removed_rows
            FOR EACH STATEMENT EXECUTE FUNCTION hospitality_private.audit_money_removed(%L)', target, watched.thing);
        EXECUTE format('CREATE TRIGGER write_emptying_to_audit_log BEFORE TRUNCATE ON %s
            FOR EACH STATEMENT EXECUTE FUNCTION hospitality_private.audit_money_removed(%L)', target, watched.thing);
    END LOOP;

    target := to_regclass('public.dining_session_table_assignments');
    IF target IS NOT NULL AND NOT EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid = target AND tgname = 'write_money_to_audit_log') THEN
        CREATE TRIGGER write_money_to_audit_log AFTER INSERT ON public.dining_session_table_assignments
            FOR EACH ROW EXECUTE FUNCTION hospitality_private.audit_table_move();
        -- Waits for the end of the save, when it is known whether another table took this one's place.
        CREATE CONSTRAINT TRIGGER write_freed_tables_to_audit_log AFTER UPDATE ON public.dining_session_table_assignments
            DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.released_at IS NULL AND NEW.released_at IS NOT NULL)
            EXECUTE FUNCTION hospitality_private.audit_table_move();
    END IF;
END;
$attach$;
SELECT hospitality_private.attach_money_audit();

REVOKE EXECUTE ON FUNCTION hospitality_private.audit_other_person(uuid, uuid), hospitality_private.audit_visit_place(uuid),
    hospitality_private.audit_money_event(text, jsonb, jsonb, boolean), hospitality_private.audit_new_money_event(),
    hospitality_private.audit_money_edited(), hospitality_private.audit_money_removed(), hospitality_private.audit_table_move(),
    hospitality_private.attach_money_audit() FROM PUBLIC, anon, authenticated;
