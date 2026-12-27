-- Staff notifications. Run as one transaction after 20261231000003_audit_money_and_orders.sql, before or after the app
-- that goes with it: the app keeps its old alerts until these tables exist.
-- The database records each alert in the same step as the change it is about, so no screen or API path can miss one.
-- Never written here: a customer's name, phone or address.
CREATE TABLE hospitality_private.notification (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id uuid NOT NULL,
    outlet_id uuid NOT NULL,
    -- What happened. The app decides from this how urgent it is and who may see it.
    kind text NOT NULL CHECK (kind ~ '^[a-z_]+\.[a-z_]+$'),
    -- The order, ticket or other record it is about.
    subject_id uuid NOT NULL,
    -- Who caused it, who is not alerted, and the one person it is for when it is not for everyone allowed to see it.
    actor_id uuid,
    target_user uuid,
    title text NOT NULL,
    body text,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz,
    -- Set once somebody has dealt with it, which stops the sound on every screen.
    resolved_at timestamptz,
    dedupe_key text NOT NULL UNIQUE
);
CREATE INDEX idx_notification_outlet ON hospitality_private.notification (tenant_id, outlet_id, created_at DESC);
CREATE INDEX idx_notification_subject ON hospitality_private.notification (subject_id) WHERE resolved_at IS NULL;
CREATE INDEX idx_notification_created ON hospitality_private.notification (created_at);
CREATE INDEX idx_notification_resolved ON hospitality_private.notification (resolved_at) WHERE resolved_at IS NOT NULL;

CREATE TABLE hospitality_private.notification_read (
    notification_id bigint NOT NULL REFERENCES hospitality_private.notification (id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    read_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE hospitality_private.notification_preference (
    tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    settings jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, user_id)
);

ALTER TABLE hospitality_private.notification ENABLE ROW LEVEL SECURITY;
ALTER TABLE hospitality_private.notification_read ENABLE ROW LEVEL SECURITY;
ALTER TABLE hospitality_private.notification_preference ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hospitality_private.notification, hospitality_private.notification_read,
    hospitality_private.notification_preference FROM PUBLIC, anon, authenticated;

CREATE FUNCTION hospitality_private.notify(
    p_kind text, p_tenant uuid, p_outlet uuid, p_subject uuid, p_actor uuid, p_title text, p_body text DEFAULT NULL,
    p_target uuid DEFAULT NULL, p_expires timestamptz DEFAULT NULL, p_key text DEFAULT NULL)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
    INSERT INTO hospitality_private.notification (kind, tenant_id, outlet_id, subject_id, actor_id, title, body, target_user, expires_at, dedupe_key)
    VALUES (p_kind, p_tenant, p_outlet, p_subject, p_actor, p_title, p_body, p_target, p_expires,
        COALESCE(p_key, p_kind || ':' || p_subject))
    ON CONFLICT (dedupe_key) DO NOTHING;
$$;

CREATE FUNCTION hospitality_private.resolve_notifications(p_subject uuid, VARIADIC p_kinds text[])
RETURNS void LANGUAGE sql SET search_path = '' AS $$
    UPDATE hospitality_private.notification SET resolved_at = now()
    WHERE subject_id = p_subject AND kind = ANY (p_kinds) AND resolved_at IS NULL;
$$;

-- The alert for one saved row. "before" is the row as it was, or null for a new one.
CREATE FUNCTION hospitality_private.notify_row(source_table text, saved jsonb, before jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    restaurant uuid := (saved->>'tenant_id')::uuid;
    branch uuid := (saved->>'outlet_id')::uuid;
    row_id uuid := (saved->>'id')::uuid;
    ticket record;
    visit uuid;
    person uuid;
    place text;
    label text;
BEGIN
    CASE source_table
    WHEN 'guest_order_requests' THEN
        IF before IS NULL THEN
            IF saved->>'status' = 'waiting' THEN
                PERFORM hospitality_private.notify('guest_order.new', restaurant, branch, row_id, NULL,
                    'New QR order · Table ' || (saved->>'table_label'), '₹' || (saved->>'expected_subtotal') || ' · accept or decline',
                    NULL, (saved->>'expires_at')::timestamptz);
            END IF;
        ELSIF saved->>'status' <> 'waiting' THEN
            PERFORM hospitality_private.resolve_notifications(row_id, 'guest_order.new', 'guest_order.overdue');
        END IF;
    WHEN 'restaurant_channel_orders' THEN
        IF before IS NULL THEN
            IF saved->>'status' = 'received' THEN
                PERFORM hospitality_private.notify('online_order.new', restaurant, branch, row_id, hospitality_private.acting_user(),
                    'New ' || initcap(saved->>'channel') || ' order', 'Order ' || (saved->>'external_order_id') || ' · accept or reject');
            END IF;
        ELSIF saved->>'status' <> 'received' THEN
            PERFORM hospitality_private.resolve_notifications(row_id, 'online_order.new');
        END IF;
    WHEN 'restaurant_kot_events' THEN
        SELECT t.id, t.station_name, o.session_id INTO ticket
        FROM public.restaurant_kot_tickets t JOIN public.restaurant_orders o ON o.id = t.order_id
        WHERE t.id = (saved->>'ticket_id')::uuid;
        IF ticket.id IS NULL THEN
            RETURN;
        END IF;
        person := (saved->>'actor_id')::uuid;
        place := COALESCE(hospitality_private.audit_visit_place(ticket.session_id), 'Order');
        CASE saved->>'event_type'
        WHEN 'queued' THEN
            PERFORM hospitality_private.notify('kitchen.new_ticket', restaurant, branch, ticket.id, person,
                'New kitchen ticket · ' || place,
                (SELECT string_agg(l.quantity || ' × ' || l.item_name, ', ' ORDER BY l.item_name, l.id)
                    FROM public.restaurant_kot_lines l WHERE l.ticket_id = ticket.id) || ' · ' || ticket.station_name);
        WHEN 'preparing' THEN
            PERFORM hospitality_private.resolve_notifications(ticket.id, 'kitchen.new_ticket');
        WHEN 'ready' THEN
            PERFORM hospitality_private.resolve_notifications(ticket.id, 'kitchen.new_ticket', 'kitchen.delayed');
            SELECT m.user_id INTO person FROM public.dining_sessions s
            JOIN public.tenant_members m ON m.id = (to_jsonb(s)->>'waiter_member_id')::uuid
            WHERE s.id = ticket.session_id;
            PERFORM hospitality_private.notify('kitchen.ready', restaurant, branch, ticket.id, (saved->>'actor_id')::uuid,
                'Ready to serve · ' || place,
                (SELECT string_agg(l.quantity || ' × ' || l.item_name, ', ' ORDER BY l.item_name, l.id)
                    FROM public.restaurant_kot_lines l WHERE l.ticket_id = ticket.id) || ' · ' || ticket.station_name,
                person);
        WHEN 'served' THEN
            PERFORM hospitality_private.resolve_notifications(ticket.id,
                'kitchen.new_ticket', 'kitchen.delayed', 'kitchen.ready', 'kitchen.unserved');
        ELSE NULL;
        END CASE;
    WHEN 'restaurant_order_item_cancellations' THEN
        IF saved->>'kitchen_status' <> 'served' THEN
            SELECT i.quantity, concat_ws(' · ', i.item_name, i.variant_name), o.session_id INTO ticket
            FROM public.restaurant_order_items i JOIN public.restaurant_orders o ON o.id = i.order_id
            WHERE i.id = (saved->>'order_item_id')::uuid;
            PERFORM hospitality_private.notify('item.cancelled', restaurant, branch, row_id, (saved->>'requested_by')::uuid,
                'Item cancelled · ' || COALESCE(hospitality_private.audit_visit_place(ticket.session_id), 'Order'),
                (SELECT (saved->>'quantity') || ' × ' || concat_ws(' · ', i.item_name, i.variant_name)
                    FROM public.restaurant_order_items i WHERE i.id = (saved->>'order_item_id')::uuid));
        END IF;
    WHEN 'restaurant_order_events' THEN
        -- Only an order the kitchen already has.
        IF saved->>'event_type' = 'cancelled' AND EXISTS (SELECT FROM public.restaurant_kot_tickets t WHERE t.order_id = (saved->>'order_id')::uuid) THEN
            SELECT o.session_id INTO visit FROM public.restaurant_orders o WHERE o.id = (saved->>'order_id')::uuid;
            PERFORM hospitality_private.notify('order.cancelled', restaurant, branch, (saved->>'order_id')::uuid, (saved->>'actor_id')::uuid,
                'Order cancelled · ' || COALESCE(hospitality_private.audit_visit_place(visit), 'Order'), 'Stop preparing it');
        END IF;
    WHEN 'session_bill_requests' THEN
        IF before IS NULL THEN
            IF saved->>'status' = 'pending' THEN
                PERFORM hospitality_private.notify('bill.requested', restaurant, branch, row_id, (saved->>'requested_by')::uuid,
                    'Bill requested · ' || COALESCE(hospitality_private.audit_visit_place((saved->>'session_id')::uuid), 'Order'));
            END IF;
        ELSIF saved->>'status' <> 'pending' THEN
            PERFORM hospitality_private.resolve_notifications(row_id, 'bill.requested');
        END IF;
    WHEN 'restaurant_financial_corrections' THEN
        label := CASE saved->>'kind' WHEN 'comp' THEN 'Free item' ELSE initcap(saved->>'kind') END;
        IF before IS NULL AND saved->>'status' = 'pending' THEN
            PERFORM hospitality_private.notify('approval.requested', restaurant, branch, row_id, (saved->>'requested_by')::uuid,
                label || ' needs approval', '₹' || to_char((saved->>'amount_minor')::numeric / 100, 'FM999999990.00') || ' · ' || (saved->>'reason'));
        ELSIF before->>'status' = 'pending' AND saved->>'status' = 'approved' THEN
            PERFORM hospitality_private.resolve_notifications(row_id, 'approval.requested');
            PERFORM hospitality_private.notify('approval.granted', restaurant, branch, row_id, (saved->>'approved_by')::uuid,
                label || ' approved', '₹' || to_char((saved->>'amount_minor')::numeric / 100, 'FM999999990.00'), (saved->>'requested_by')::uuid);
        END IF;
    WHEN 'restaurant_payment_refunds' THEN
        row_id := (saved->>'correction_id')::uuid;
        IF saved->>'state' = 'review' AND before->>'state' IS DISTINCT FROM 'review' THEN
            PERFORM hospitality_private.notify('refund.review', restaurant, branch, row_id, NULL,
                'A refund needs review', '₹' || to_char((saved->>'amount')::numeric / 100, 'FM999999990.00'));
        ELSIF saved->>'state' = 'processed' THEN
            PERFORM hospitality_private.resolve_notifications(row_id, 'refund.review');
        END IF;
    WHEN 'restaurant_payment_attempts' THEN
        IF saved->>'status' = 'rejected' AND before->>'status' IS DISTINCT FROM 'rejected' THEN
            PERFORM hospitality_private.notify('payment.rejected', restaurant, branch, row_id, (saved->>'verified_by')::uuid,
                'Payment rejected', '₹' || to_char((saved->>'amount')::numeric / 100, 'FM999999990.00'));
        END IF;
    WHEN 'dining_sessions' THEN
        IF saved->>'closed_at' IS NOT NULL THEN
            PERFORM hospitality_private.resolve_notifications(row_id, 'table.assigned');
        ELSIF saved->>'waiter_member_id' IS NOT NULL AND saved->>'waiter_member_id' IS DISTINCT FROM before->>'waiter_member_id' THEN
            SELECT m.user_id INTO person FROM public.tenant_members m WHERE m.id = (saved->>'waiter_member_id')::uuid;
            IF person IS NOT NULL THEN
                PERFORM hospitality_private.notify('table.assigned', restaurant, branch, row_id, hospitality_private.acting_user(),
                    COALESCE(hospitality_private.audit_visit_place(row_id), 'A table') || ' is yours', NULL, person, NULL,
                    'table.assigned:' || row_id || ':' || person);
            END IF;
        END IF;
    WHEN 'outlet_inventory_balances' THEN
        SELECT i.name, i.base_unit INTO ticket FROM public.inventory_items i WHERE i.id = (saved->>'inventory_item_id')::uuid;
        IF (saved->>'quantity_on_hand')::numeric <= 0 AND COALESCE((before->>'quantity_on_hand')::numeric, 0) > 0 THEN
            PERFORM hospitality_private.resolve_notifications(row_id, 'stock.low');
            PERFORM hospitality_private.notify('stock.out', restaurant, branch, row_id, hospitality_private.acting_user(),
                'Out of stock · ' || ticket.name, NULL, NULL, NULL, 'stock.out:' || row_id || ':' || (saved->>'version'));
        ELSIF (saved->>'quantity_on_hand')::numeric > (saved->>'reorder_point')::numeric THEN
            PERFORM hospitality_private.resolve_notifications(row_id, 'stock.low', 'stock.out');
        ELSIF (saved->>'quantity_on_hand')::numeric > 0 AND (saved->>'reorder_point')::numeric > 0 THEN
            PERFORM hospitality_private.resolve_notifications(row_id, 'stock.out');
            IF (before->>'quantity_on_hand')::numeric > (before->>'reorder_point')::numeric THEN
                PERFORM hospitality_private.notify('stock.low', restaurant, branch, row_id, hospitality_private.acting_user(),
                    'Low stock · ' || ticket.name, trim_scale((saved->>'quantity_on_hand')::numeric) || ' ' || ticket.base_unit || ' left',
                    NULL, NULL, 'stock.low:' || row_id || ':' || (saved->>'version'));
            END IF;
        END IF;
    ELSE NULL;
    END CASE;
END;
$$;

CREATE FUNCTION hospitality_private.notify_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    -- An alert that can't be written must never stop an order, a bill or a payment.
    BEGIN
        PERFORM hospitality_private.notify_row(TG_TABLE_NAME, to_jsonb(NEW), CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END);
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'Notification for % was not recorded: %', TG_TABLE_NAME, SQLERRM;
    END;
    RETURN NULL;
END;
$$;

-- These tables come from separate updates, so this runs from here and again from those. Safe to repeat.
CREATE FUNCTION hospitality_private.attach_notifications()
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $attach$
DECLARE
    watched record;
    target regclass;
BEGIN
    FOR watched IN SELECT * FROM (VALUES
        ('guest_order_requests', 'INSERT OR UPDATE OF status', NULL),
        ('restaurant_channel_orders', 'INSERT OR UPDATE OF status', NULL),
        ('restaurant_kot_events', 'INSERT', NULL),
        ('restaurant_order_item_cancellations', 'INSERT', NULL),
        ('restaurant_order_events', 'INSERT', $$NEW.event_type = 'cancelled'$$),
        ('session_bill_requests', 'INSERT OR UPDATE OF status', NULL),
        ('restaurant_financial_corrections', 'INSERT OR UPDATE OF status', NULL),
        ('restaurant_payment_refunds', 'INSERT OR UPDATE OF state', NULL),
        ('restaurant_payment_attempts', 'UPDATE OF status', $$NEW.status = 'rejected'$$),
        ('dining_sessions', 'UPDATE', NULL),
        ('outlet_inventory_balances', 'UPDATE OF quantity_on_hand, reorder_point', NULL)
    ) AS w(table_name, events, only_when) LOOP
        target := to_regclass('public.' || watched.table_name);
        CONTINUE WHEN target IS NULL OR EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid = target AND tgname = 'write_notification');
        -- Visits change often, so only a new waiter or a closed visit runs anything.
        IF watched.table_name = 'dining_sessions' THEN
            CONTINUE WHEN NOT EXISTS (SELECT FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'dining_sessions' AND column_name = 'waiter_member_id');
            CREATE TRIGGER write_notification AFTER UPDATE OF waiter_member_id, closed_at ON public.dining_sessions
                FOR EACH ROW EXECUTE FUNCTION hospitality_private.notify_change();
        ELSE
            EXECUTE format('CREATE TRIGGER write_notification AFTER %s ON %s FOR EACH ROW %s EXECUTE FUNCTION hospitality_private.notify_change()',
                watched.events, target, COALESCE('WHEN (' || watched.only_when || ')', ''));
        END IF;
    END LOOP;
END;
$attach$;

-- Reminders for work nobody has picked up. The app runs this every half minute.
CREATE FUNCTION hospitality_private.raise_overdue_notifications(guest_wait interval, kitchen_wait interval, serve_wait interval)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    UPDATE hospitality_private.notification SET resolved_at = now() WHERE resolved_at IS NULL AND expires_at < now();

    PERFORM hospitality_private.notify('guest_order.overdue', n.tenant_id, n.outlet_id, n.subject_id, NULL,
        'Still waiting: ' || n.title, 'No one has accepted or declined it', NULL, n.expires_at)
    FROM hospitality_private.notification n
    WHERE n.kind = 'guest_order.new' AND n.resolved_at IS NULL AND n.created_at < now() - guest_wait;

    PERFORM hospitality_private.notify('kitchen.unserved', n.tenant_id, n.outlet_id, n.subject_id, NULL,
        'Not served yet · ' || split_part(n.title, ' · ', 2), n.body)
    FROM hospitality_private.notification n
    WHERE n.kind = 'kitchen.ready' AND n.resolved_at IS NULL AND n.created_at < now() - serve_wait
        AND n.created_at > now() - interval '6 hours';

    IF to_regclass('public.restaurant_kot_tickets') IS NOT NULL THEN
        PERFORM hospitality_private.notify('kitchen.delayed', t.tenant_id, t.outlet_id, t.id, NULL,
            'Kitchen delay · ' || COALESCE(hospitality_private.audit_visit_place(o.session_id), 'Order'),
            t.station_name || ' · not ready after ' || (EXTRACT(epoch FROM kitchen_wait)::int / 60) || ' minutes')
        FROM public.restaurant_kot_tickets t JOIN public.restaurant_orders o ON o.id = t.order_id
        WHERE t.status IN ('queued', 'preparing') AND t.created_at < now() - kitchen_wait AND t.created_at > now() - interval '6 hours';
    END IF;

    DELETE FROM hospitality_private.notification WHERE created_at < now() - interval '7 days';
END;
$$;

REVOKE ALL ON FUNCTION hospitality_private.notify(text, uuid, uuid, uuid, uuid, text, text, uuid, timestamptz, text),
    hospitality_private.resolve_notifications(uuid, text[]), hospitality_private.notify_row(text, jsonb, jsonb),
    hospitality_private.notify_change(), hospitality_private.attach_notifications(),
    hospitality_private.raise_overdue_notifications(interval, interval, interval) FROM PUBLIC, anon, authenticated;

SELECT hospitality_private.attach_notifications();
