-- 4-digit PINs for waiters and kitchen staff. The app needs to know how long each stored PIN is, because the hash doesn't say.
-- Run as one transaction, before the app that goes with it. Every PIN so far has 6 digits and keeps working.
ALTER TABLE hospitality_private.staff_pin
    ADD COLUMN pin_length integer NOT NULL DEFAULT 6 CONSTRAINT staff_pin_length CHECK (pin_length IN (4, 6));
