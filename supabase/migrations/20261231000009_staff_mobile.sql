-- Staff can sign in with their mobile number instead of their employee ID. The number is optional.
-- Run as one transaction after 20261231000008_pin_length.sql, and before the app that goes with it.
-- Kept in full international form, such as +919876543210, so a code can be sent to it later. Unique within a restaurant only:
-- the paired device says which person is signing in, as it does for employee IDs.
ALTER TABLE hospitality_private.staff_pin
    ADD COLUMN mobile text CONSTRAINT staff_pin_mobile_format CHECK (mobile ~ '^\+[1-9][0-9]{7,14}$'),
    ADD CONSTRAINT staff_pin_tenant_mobile_key UNIQUE (tenant_id, mobile);
