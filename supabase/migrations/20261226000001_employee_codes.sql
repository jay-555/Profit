-- Employee codes a restaurant can choose, and a separate counter for wrong manager-approval PINs.
-- Run as one transaction, before the app that goes with it. Existing EMP codes keep working.
ALTER TABLE hospitality_private.staff_pin DROP CONSTRAINT staff_pin_employee_id_key;
-- Codes are stored in capitals, so "ravi" and "RAVI" are one code.
ALTER TABLE hospitality_private.staff_pin ADD CONSTRAINT staff_pin_employee_id_format
    CHECK (employee_id ~ '^([A-Z0-9]{2,12}|EMP[A-F0-9]{10})$');
-- Unique within a restaurant, not across restaurants. The paired browser says which person is signing in.
ALTER TABLE hospitality_private.staff_pin ADD CONSTRAINT staff_pin_tenant_employee_key UNIQUE (tenant_id, employee_id);
CREATE INDEX idx_staff_pin_employee ON hospitality_private.staff_pin (employee_id);
ALTER TABLE hospitality_private.staff_pin
    ADD COLUMN approval_failures integer NOT NULL DEFAULT 0,
    ADD COLUMN approval_locked_until timestamptz;
