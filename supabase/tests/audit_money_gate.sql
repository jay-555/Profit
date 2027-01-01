-- Test only: run on the disposable rehearsal database after every pending update, never on a real project.
BEGIN;

DO $$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'This is a test file for the disposable rehearsal database.';
    END IF;
END;
$$;

INSERT INTO auth.users (id, email) VALUES
    ('20000000-0000-0000-0000-000000000c01', 'money-cashier@example.invalid'),
    ('20000000-0000-0000-0000-000000000c02', 'money-manager@example.invalid');
INSERT INTO public.profiles (id, email, full_name) VALUES
    ('20000000-0000-0000-0000-000000000c01', 'money-cashier@example.invalid', 'Cara'),
    ('20000000-0000-0000-0000-000000000c02', 'money-manager@example.invalid', 'Mira')
ON CONFLICT (id) DO UPDATE SET full_name = excluded.full_name;
INSERT INTO public.tenants (id, name, slug) VALUES ('10000000-0000-0000-0000-000000000c01', 'Money fixture', 'money-fixture');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
    ('10000000-0000-0000-0000-000000000c01', '20000000-0000-0000-0000-000000000c01', 'cashier'),
    ('10000000-0000-0000-0000-000000000c01', '20000000-0000-0000-0000-000000000c02', 'manager');
INSERT INTO public.outlets (id, tenant_id, name) VALUES
    ('40000000-0000-0000-0000-000000000c01', '10000000-0000-0000-0000-000000000c01', 'Main');

-- What the money and order entries added since the last call say, oldest first.
CREATE FUNCTION pg_temp.new_entries() RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE
    seen bigint := COALESCE(NULLIF(current_setting('gate.seen', true), ''), '0')::bigint;
    found text[];
    last_id bigint;
BEGIN
    SELECT array_agg(concat_ws('|', category, action, COALESCE(actor_name, actor_kind), COALESCE(subject_name, '-'),
        NULLIF(details, '{}'), reason) ORDER BY id), max(id)
    INTO found, last_id FROM hospitality_private.audit_event
    WHERE id > seen AND tenant_id = '10000000-0000-0000-0000-000000000c01' AND category IN ('money', 'orders');
    PERFORM set_config('gate.seen', COALESCE(last_id, seen)::text, true);
    RETURN found;
END;
$$;
CREATE FUNCTION pg_temp.expect(what text, VARIADIC wanted text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    found text[] := pg_temp.new_entries();
BEGIN
    IF found IS DISTINCT FROM wanted THEN
        RAISE EXCEPTION E'%: expected\n%\nbut found\n%', what, array_to_string(wanted, E'\n'), array_to_string(found, E'\n');
    END IF;
END;
$$;

-- Tables. Every step here shares one time, so each one is moved into the past before the next.
INSERT INTO public.dining_areas (id, outlet_id, name) VALUES ('70000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', 'Hall');
INSERT INTO public.dining_tables (id, outlet_id, area_id, label, seats)
SELECT ('71000000-0000-0000-0000-000000000c0' || n)::uuid, '40000000-0000-0000-0000-000000000c01', '70000000-0000-0000-0000-000000000c01', 'T' || n, 4
FROM generate_series(1, 3) n;
INSERT INTO public.live_dining_tables (table_id, tenant_id, outlet_id)
SELECT id, '10000000-0000-0000-0000-000000000c01', outlet_id FROM public.dining_tables WHERE outlet_id = '40000000-0000-0000-0000-000000000c01'
ON CONFLICT DO NOTHING;
INSERT INTO public.dining_sessions (id, tenant_id, outlet_id, table_id, guest_count, opened_by, billing_mode) VALUES
    ('72000000-0000-0000-0000-000000000c01', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01',
     '71000000-0000-0000-0000-000000000c01', 2, '20000000-0000-0000-0000-000000000c01', 'session');
CREATE FUNCTION pg_temp.seat(place int) RETURNS void LANGUAGE sql AS $$
    INSERT INTO public.dining_session_table_assignments (session_id, table_id, tenant_id, outlet_id, assigned_by)
    VALUES ('72000000-0000-0000-0000-000000000c01', ('71000000-0000-0000-0000-000000000c0' || place)::uuid, '10000000-0000-0000-0000-000000000c01',
        '40000000-0000-0000-0000-000000000c01', '20000000-0000-0000-0000-000000000c01');
$$;
CREATE FUNCTION pg_temp.leave(place int) RETURNS void LANGUAGE sql AS $$
    UPDATE public.dining_session_table_assignments SET released_at = now(), released_by = '20000000-0000-0000-0000-000000000c02'
    WHERE session_id = '72000000-0000-0000-0000-000000000c01' AND table_id = ('71000000-0000-0000-0000-000000000c0' || place)::uuid AND released_at IS NULL;
$$;
CREATE FUNCTION pg_temp.later() RETURNS void LANGUAGE sql AS $$
    UPDATE public.dining_sessions SET opened_at = opened_at - interval '1 hour' WHERE id = '72000000-0000-0000-0000-000000000c01';
    UPDATE public.dining_session_table_assignments SET assigned_at = assigned_at - interval '1 hour', released_at = released_at - interval '1 hour'
    WHERE session_id = '72000000-0000-0000-0000-000000000c01';
$$;
SELECT pg_temp.seat(1);
SET CONSTRAINTS public.write_freed_tables_to_audit_log IMMEDIATE;
SELECT pg_temp.expect('Seating guests', VARIADIC NULL::text[]);
SELECT pg_temp.later(), pg_temp.seat(2);
SELECT pg_temp.expect('Joining a table', 'orders|table.joined|Cara|T2 with T1');
SELECT pg_temp.later(), pg_temp.leave(2);
SELECT pg_temp.expect('Freeing one of two tables', 'orders|table.freed|Mira|T2|{"stillSeatedAt": "T1"}');
SET CONSTRAINTS public.write_freed_tables_to_audit_log DEFERRED;
SELECT pg_temp.later(), pg_temp.leave(1);
SELECT pg_temp.seat(3);
SET CONSTRAINTS public.write_freed_tables_to_audit_log IMMEDIATE;
SELECT pg_temp.expect('Moving guests', 'orders|table.moved|Cara|T1 to T3');
SELECT pg_temp.later();

-- An order sent to the kitchen
INSERT INTO public.restaurant_orders (id, tenant_id, outlet_id, session_id, status, created_by)
SELECT ('73000000-0000-0000-0000-000000000c0' || n)::uuid, '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01',
    '72000000-0000-0000-0000-000000000c01', 'confirmed', '20000000-0000-0000-0000-000000000c01' FROM generate_series(1, 2) n;
INSERT INTO public.restaurant_order_items (id, order_id, tenant_id, outlet_id, menu_item_id, variant_id, item_name, variant_name, tax_category, unit_price, quantity)
SELECT ('74000000-0000-0000-0000-000000000c0' || n)::uuid, ('73000000-0000-0000-0000-000000000c0' || n)::uuid, '10000000-0000-0000-0000-000000000c01',
    '40000000-0000-0000-0000-000000000c01', gen_random_uuid(), CASE WHEN size IS NOT NULL THEN gen_random_uuid() END, item, size, 'food', price, 3
FROM (VALUES (1, 'Paneer Tikka', 'Half', 180), (2, 'Lassi', NULL, 60)) AS i(n, item, size, price);
INSERT INTO public.restaurant_kot_tickets (id, tenant_id, outlet_id, order_id, dispatch_id, order_version, station_id, station_name, created_by) VALUES
    ('75000000-0000-0000-0000-000000000c01', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01',
     '73000000-0000-0000-0000-000000000c01', gen_random_uuid(), 0, gen_random_uuid(), 'Tandoor', '20000000-0000-0000-0000-000000000c01');
CREATE FUNCTION pg_temp.slip(printed text, sort text, minutes int) RETURNS void LANGUAGE sql AS $$
    INSERT INTO public.restaurant_kot_print_jobs (id, tenant_id, outlet_id, ticket_id, operation_id, status, created_by, kind, created_at)
    VALUES (gen_random_uuid(), '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', '75000000-0000-0000-0000-000000000c01',
        gen_random_uuid(), printed, '20000000-0000-0000-0000-000000000c01', sort, now() + make_interval(mins => minutes));
$$;
SELECT pg_temp.slip('failed', 'kot', 1), pg_temp.slip('printed', 'kot', 2), pg_temp.slip('queued', 'cancelled', 3);
SELECT pg_temp.expect('A new order and its first slip', VARIADIC NULL::text[]);
SELECT pg_temp.slip('queued', 'kot', 4);
SELECT pg_temp.expect('A second slip', 'orders|kitchen_ticket.reprinted|Cara|Table T3|{"station": "Tandoor"}');

INSERT INTO public.restaurant_order_item_cancellations (tenant_id, outlet_id, order_id, order_item_id, operation_id, quantity, quantity_before,
    reason_code, note, kitchen_status, outcome, requested_by, approved_by) VALUES
    ('10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', '73000000-0000-0000-0000-000000000c01', '74000000-0000-0000-0000-000000000c01',
     gen_random_uuid(), 1, 3, 'wrong_item', 'Guest is vegan', 'preparing', 'no_charge', '20000000-0000-0000-0000-000000000c01', '20000000-0000-0000-0000-000000000c02');
SELECT pg_temp.expect('A cancelled item names both people', 'orders|item.cancelled|Cara|Paneer Tikka · Half|'
    '{"place": "Table T3", "kitchen": "preparing", "quantity": 1, "approvedBy": "Mira", "valueMinor": 18000, "stillCharged": false, "quantityBefore": 3}|wrong item: Guest is vegan');
UPDATE public.restaurant_orders SET status = 'cancelled' WHERE id = '73000000-0000-0000-0000-000000000c02';
INSERT INTO public.restaurant_order_events (order_id, tenant_id, outlet_id, version, event_type, actor_id, reason) VALUES
    ('73000000-0000-0000-0000-000000000c02', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', 1, 'cancelled',
     '20000000-0000-0000-0000-000000000c01', 'Guests left');
SELECT pg_temp.expect('A cancelled order', 'orders|order.cancelled|Cara|Table T3|{"items": "3 × Lassi"}|Guests left');

-- Orders guests send themselves, and online orders
INSERT INTO public.guest_order_requests (id, tenant_id, outlet_id, table_label, guest_key_hash, expected_subtotal, expires_at) VALUES
    ('76000000-0000-0000-0000-000000000c01', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', 'T1', repeat('a', 64), 240.50, now() + interval '1 hour');
UPDATE public.guest_order_requests SET status = 'declined', decided_by = '20000000-0000-0000-0000-000000000c01', decided_at = now(), decline_reason = 'Kitchen closed'
WHERE id = '76000000-0000-0000-0000-000000000c01';
SELECT pg_temp.expect('A declined guest order', 'orders|guest_order.declined|Cara|Table T1|{"valueMinor": 24050}|Kitchen closed');
INSERT INTO public.restaurant_channel_orders (id, tenant_id, outlet_id, channel, external_order_id, customer_name, customer_phone, delivery_address) VALUES
    ('77000000-0000-0000-0000-000000000c01', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', 'zomato', 'Z-9', 'Private Person', '9876543210', '12 Hidden Road');
SELECT set_config('app.actor', '20000000-0000-0000-0000-000000000c02', true), set_config('app.source', 'app', true);
UPDATE public.restaurant_channel_orders SET status = 'rejected', rejected_at = now(), reject_reason = 'Too far' WHERE id = '77000000-0000-0000-0000-000000000c01';
SELECT pg_temp.expect('A rejected online order', 'orders|online_order.rejected|Mira|Zomato Z-9|Too far');
SELECT set_config('app.actor', '', true), set_config('app.source', '', true);

-- Bills
CREATE FUNCTION pg_temp.bill(n int, discount bigint, part text, snapshot jsonb) RETURNS void LANGUAGE sql AS $$
    INSERT INTO public.session_bill_requests (id, tenant_id, outlet_id, session_id, operation_id, requested_by, revision)
    VALUES (('78000000-0000-0000-0000-000000000c0' || n)::uuid, '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01',
        '72000000-0000-0000-0000-000000000c01', gen_random_uuid(), '20000000-0000-0000-0000-000000000c01', n::text);
    INSERT INTO public.restaurant_bills (id, tenant_id, outlet_id, session_id, request_id, currency, bill_number, operation_id, request_hash, calculation_version,
        policy_snapshot, receipt_snapshot, subtotal_minor, discount_minor, service_minor, taxable_minor, tax_minor, rounding_minor, total_minor, issued_by, split_role)
    VALUES (('79000000-0000-0000-0000-000000000c0' || n)::uuid, '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01',
        '72000000-0000-0000-0000-000000000c01', ('78000000-0000-0000-0000-000000000c0' || n)::uuid, 'INR', 'INV-' || n, gen_random_uuid(), repeat('a', 64), 'fixture',
        snapshot, '{}', 50000, discount, 0, 50000 - discount, 0, 0, 50000 - discount, '20000000-0000-0000-0000-000000000c01', part);
$$;
SELECT pg_temp.bill(1, 0, NULL, '{}');
SELECT pg_temp.expect('An ordinary bill', VARIADIC NULL::text[]);
UPDATE public.restaurant_bills SET superseded_at = now(), split_role = 'parent' WHERE id = '79000000-0000-0000-0000-000000000c01';
SELECT pg_temp.expect('A bill put aside for a split', VARIADIC NULL::text[]);
SELECT pg_temp.bill(2, 5000, NULL, '{"SessionInvoice": {"Discount": {"Kind": 1, "Value": 1000, "Reason": "Regular guest"}, "CouponCode": null, "CustomerTagName": "Regular"}}');
SELECT pg_temp.expect('A discount', 'money|bill.discounted|Cara|INV-2|'
    '{"totalMinor": 45000, "customerTag": "Regular", "discountBps": 1000, "discountMinor": 5000, "subtotalMinor": 50000}|Regular guest');
UPDATE public.restaurant_bills SET superseded_at = now() WHERE id = '79000000-0000-0000-0000-000000000c02';
SELECT pg_temp.bill(3, 5000, 'child', '{}');
SELECT pg_temp.expect('One part of a split bill', VARIADIC NULL::text[]);

INSERT INTO public.session_bill_splits (id, tenant_id, outlet_id, session_id, kind, bill_count, parent_bill_id, operation_id, actor_id) VALUES
    ('7a000000-0000-0000-0000-000000000c01', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', '72000000-0000-0000-0000-000000000c01',
     'equal', 2, '79000000-0000-0000-0000-000000000c01', gen_random_uuid(), '20000000-0000-0000-0000-000000000c01');
SELECT set_config('app.actor', '20000000-0000-0000-0000-000000000c02', true), set_config('app.source', 'app', true);
UPDATE public.session_bill_splits SET undone_at = now() WHERE id = '7a000000-0000-0000-0000-000000000c01';
SELECT pg_temp.expect('A split and its undo', 'money|bill.split|Cara|INV-1|{"bills": 2, "splitBy": "equal"}', 'money|bill.split_undone|Mira|INV-1|{"bills": 2, "splitBy": "equal"}');
SELECT set_config('app.actor', '', true), set_config('app.source', '', true);

-- Payments, dues and corrections
INSERT INTO public.restaurant_customers (id, tenant_id, display_name, phone) VALUES
    ('7b000000-0000-0000-0000-000000000c01', '10000000-0000-0000-0000-000000000c01', 'Private Person', '+919876543210');
CREATE FUNCTION pg_temp.pay(n int, how text, amount bigint) RETURNS void LANGUAGE sql AS $$
    INSERT INTO public.restaurant_bill_events (bill_id, tenant_id, outlet_id, version, event_type, actor_id, operation_id)
    VALUES ('79000000-0000-0000-0000-000000000c03', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', n, 'payment_recorded',
        '20000000-0000-0000-0000-000000000c01', ('7c000000-0000-0000-0000-000000000c0' || n)::uuid);
    INSERT INTO public.restaurant_bill_payments (id, bill_id, tenant_id, outlet_id, operation_id, request_hash, method, amount_minor, recorded_by,
        cash_tendered_minor, cash_change_minor, resulting_bill_version, remaining_minor, due_customer_id)
    VALUES (('7d000000-0000-0000-0000-000000000c0' || n)::uuid, '79000000-0000-0000-0000-000000000c03', '10000000-0000-0000-0000-000000000c01',
        '40000000-0000-0000-0000-000000000c01', ('7c000000-0000-0000-0000-000000000c0' || n)::uuid, repeat('b', 64), how, amount, '20000000-0000-0000-0000-000000000c01',
        CASE how WHEN 'cash' THEN amount END, 0, n, 0, CASE how WHEN 'due' THEN '7b000000-0000-0000-0000-000000000c01'::uuid END);
$$;
SELECT pg_temp.pay(1, 'cash', 25000);
UPDATE public.restaurant_bills SET status = 'paid', version = 1 WHERE id = '79000000-0000-0000-0000-000000000c03';
SELECT pg_temp.expect('An ordinary payment', VARIADIC NULL::text[]);
SELECT pg_temp.pay(2, 'due', 20000);
INSERT INTO public.restaurant_due_collections (id, due_payment_id, tenant_id, outlet_id, operation_id, request_hash, method, amount_minor, cash_tendered_minor, cash_change_minor, collected_by) VALUES
    ('7e000000-0000-0000-0000-000000000c01', '7d000000-0000-0000-0000-000000000c02', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01',
     gen_random_uuid(), repeat('c', 64), 'cash', 20000, 20000, 0, '20000000-0000-0000-0000-000000000c02');
SELECT pg_temp.expect('A due given and collected',
    'money|due.given|Cara|INV-3|{"customerId": "7b000000-0000-0000-0000-000000000c01", "amountMinor": 20000}',
    'money|due.collected|Mira|INV-3|{"customerId": "7b000000-0000-0000-0000-000000000c01", "amountMinor": 20000, "paymentMethod": "cash"}');

INSERT INTO public.restaurant_financial_corrections (id, tenant_id, outlet_id, bill_id, kind, status, reason, amount_minor, order_item_id, payment_id, requested_by, operation_id, request_hash) VALUES
    ('7f000000-0000-0000-0000-000000000c01', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', '79000000-0000-0000-0000-000000000c03',
     'comp', 'pending', 'Served late', 18000, '74000000-0000-0000-0000-000000000c01', NULL, '20000000-0000-0000-0000-000000000c01', gen_random_uuid(), repeat('d', 64)),
    ('7f000000-0000-0000-0000-000000000c02', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', '79000000-0000-0000-0000-000000000c03',
     'refund', 'pending', 'Cold food', 5000, NULL, '7d000000-0000-0000-0000-000000000c01', '20000000-0000-0000-0000-000000000c01', gen_random_uuid(), repeat('e', 64));
UPDATE public.restaurant_financial_corrections SET status = 'approved', approved_by = '20000000-0000-0000-0000-000000000c02', approved_at = now()
WHERE id = '7f000000-0000-0000-0000-000000000c01';
SELECT pg_temp.expect('A free item and a refund',
    'money|comp.requested|Cara|INV-3 · Paneer Tikka|{"amountMinor": 18000}|Served late',
    'money|refund.requested|Cara|INV-3|{"amountMinor": 5000}|Cold food',
    'money|comp.approved|Mira|INV-3 · Paneer Tikka|{"amountMinor": 18000, "requestedBy": "Cara"}|Served late');

-- Online payment checks belong to an update that is not in this database, so stand-ins show they join when it arrives.
CREATE TABLE public.restaurant_payment_attempts (id uuid, tenant_id uuid, outlet_id uuid, bill_id uuid, method text, amount bigint, status text, reference text, verified_by uuid, resolved_at timestamptz);
CREATE TABLE public.restaurant_payment_refunds (correction_id uuid, payment_id uuid, tenant_id uuid, outlet_id uuid, amount bigint, actor uuid, state text, reference text, created_at timestamptz DEFAULT now());
INSERT INTO public.restaurant_payment_attempts
SELECT gen_random_uuid(), '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', '79000000-0000-0000-0000-000000000c03', 'upi', amount, status, 'NOTSEEN',
    CASE status WHEN 'rejected' THEN '20000000-0000-0000-0000-000000000c02'::uuid END, '2026-01-02' FROM (VALUES (100, 'rejected'), (200, 'pending'), (300, 'pending')) AS a(amount, status);
SELECT hospitality_private.attach_money_audit();
SELECT pg_temp.expect('Copying in what came before, once', 'money|payment.rejected|Mira|INV-3|{"amountMinor": 100, "paymentMethod": "upi"}|NOTSEEN');
SELECT hospitality_private.attach_money_audit();
UPDATE public.restaurant_payment_attempts SET status = 'rejected', verified_by = '20000000-0000-0000-0000-000000000c01', resolved_at = now() WHERE amount = 200;
UPDATE public.restaurant_payment_attempts SET status = 'rejected', resolved_at = now() WHERE amount = 300;
SELECT pg_temp.expect('A rejected payment, and one that timed out', 'money|payment.rejected|Cara|INV-3|{"amountMinor": 200, "paymentMethod": "upi"}|NOTSEEN');
INSERT INTO public.restaurant_payment_refunds (correction_id, payment_id, tenant_id, outlet_id, amount, actor, state) VALUES
    ('7f000000-0000-0000-0000-000000000c02', '7d000000-0000-0000-0000-000000000c01', '10000000-0000-0000-0000-000000000c01', '40000000-0000-0000-0000-000000000c01', 5000,
     '20000000-0000-0000-0000-000000000c02', 'submitted');
UPDATE public.restaurant_payment_refunds SET state = 'submitted';
UPDATE public.restaurant_payment_refunds SET state = 'processed', reference = 'rf_1';
SELECT pg_temp.expect('A refund sent and paid', 'money|refund.sent|Mira|INV-3|{"amountMinor": 5000}', 'money|refund.paid|Mira|INV-3|{"reference": "rf_1", "amountMinor": 5000}');

DO $$
BEGIN
    IF (SELECT count(*) FROM hospitality_private.audit_event WHERE tenant_id = '10000000-0000-0000-0000-000000000c01' AND imported) <> 1
       OR EXISTS (SELECT FROM hospitality_private.audit_event WHERE imported AND action = 'payment.rejected' AND at <> '2026-01-02'::timestamptz) THEN
        RAISE EXCEPTION 'History was not copied in once, with its own time';
    END IF;
    IF EXISTS (SELECT FROM hospitality_private.audit_event e WHERE tenant_id = '10000000-0000-0000-0000-000000000c01' AND e::text ~ 'Private Person|9876543210|Hidden Road') THEN
        RAISE EXCEPTION 'A customer''s details reached the log';
    END IF;
END;
$$;

-- Around the app: every edit and every removal, for GST. Nobody is named unless the app names them.
UPDATE public.restaurant_bills SET subtotal_minor = 40000, taxable_minor = 35000, total_minor = 35000 WHERE id = '79000000-0000-0000-0000-000000000c03';
UPDATE public.restaurant_bill_payments SET amount_minor = 15000 WHERE id = '7d000000-0000-0000-0000-000000000c02';
UPDATE public.restaurant_bill_payments SET amount_minor = 15000 WHERE id = '7d000000-0000-0000-0000-000000000c02';
SELECT pg_temp.expect('Edited amounts',
    'money|bill.edited|database|INV-3|{"changes": {"total_minor": [45000, 35000], "taxable_minor": [45000, 35000], "subtotal_minor": [50000, 40000]}}',
    'money|payment.edited|database|INV-3|{"changes": {"amount_minor": [20000, 15000]}}');
DELETE FROM public.restaurant_due_collections WHERE tenant_id = '10000000-0000-0000-0000-000000000c01';
DELETE FROM public.restaurant_financial_corrections WHERE tenant_id = '10000000-0000-0000-0000-000000000c01';
DELETE FROM public.restaurant_bill_payments WHERE id = '7d000000-0000-0000-0000-000000000c02';
DELETE FROM public.restaurant_bill_payments WHERE id = '7d000000-0000-0000-0000-000000000c02';
SELECT pg_temp.expect('Removed rows', 'money|due_collection.removed|database|-|{"count": 1, "amountMinor": 20000}',
    'money|correction.removed|database|-|{"count": 2, "amountMinor": 23000}', 'money|payment.removed|database|-|{"count": 1, "amountMinor": 15000}');
SET CONSTRAINTS ALL IMMEDIATE;
TRUNCATE public.restaurant_bills CASCADE;
DO $$
BEGIN
    IF NOT pg_temp.new_entries() @> ARRAY['money|bill.removed|database|INV-1, INV-2, INV-3|{"count": 3, "amountMinor": 130000}',
        'money|payment.removed|database|-|{"count": 1, "amountMinor": 25000}'] THEN
        RAISE EXCEPTION 'Emptying the bills was not recorded';
    END IF;
END;
$$;

DO $$
BEGIN
    IF has_function_privilege('authenticated', 'hospitality_private.attach_money_audit()', 'EXECUTE')
       OR has_function_privilege('anon', 'hospitality_private.audit_money_event(text,jsonb,jsonb,boolean)', 'EXECUTE') THEN
        RAISE EXCEPTION 'App users can call the log functions';
    END IF;
END;
$$;
ROLLBACK;
\echo Money and order activity log passed
