-- Review-only diagnostic. No schema changes, data writes or migration registration.
-- Each row identifies a missing prerequisite. Run separately only after review.
WITH required(relation_name, columns_needed) AS (
    VALUES
        ('tenants', 'id is_active'),
        ('tenant_members', 'id tenant_id user_id is_active role role_id'),
        ('tenant_roles', 'id tenant_id role_key permission_keys'),
        ('staff_outlet_assignments', 'tenant_id member_id outlet_id role_id'),
        ('outlets', 'id tenant_id name is_active'),
        ('restaurant_bills', 'tenant_id outlet_id order_id issued_at total_minor'),
        ('restaurant_bill_payments', 'tenant_id outlet_id recorded_at method amount_minor'),
        ('live_dining_tables', 'tenant_id outlet_id status'),
        ('dining_sessions', 'id tenant_id outlet_id table_id closed_at'),
        ('dining_tables', 'id outlet_id label'),
        ('dining_session_customers', 'tenant_id outlet_id customer_id'),
        ('inventory_items', 'tenant_id id is_active'),
        ('outlet_inventory_balances', 'tenant_id outlet_id inventory_item_id quantity_on_hand reorder_point par_level'),
        ('restaurant_kot_tickets', 'tenant_id outlet_id order_id status'),
        ('restaurant_orders', 'id tenant_id outlet_id session_id status created_at'),
        ('restaurant_order_items', 'order_id unit_price quantity')
), expected AS (
    SELECT relation_name, unnest(string_to_array(columns_needed, ' ')) AS column_name
    FROM required
)
SELECT 'public.' || e.relation_name || '.' || e.column_name AS missing_or_inaccessible
FROM expected e
WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = e.relation_name
      AND c.column_name = e.column_name
)
UNION ALL
SELECT 'hospitality_private.effective_permissions(uuid,uuid)'
WHERE to_regprocedure('hospitality_private.effective_permissions(uuid,uuid)') IS NULL
ORDER BY 1;
