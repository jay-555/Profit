-- Optional second sign-in step for owners and admins. Run as one transaction, before the app that goes with it.
-- Nobody has it on until they turn it on themselves.
CREATE TABLE hospitality_private.second_step (
    user_id uuid PRIMARY KEY,
    enabled_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE hospitality_private.second_step ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hospitality_private.second_step FROM PUBLIC, anon, authenticated;

ALTER TABLE hospitality_private.sign_in_event DROP CONSTRAINT sign_in_event_kind_check;
ALTER TABLE hospitality_private.sign_in_event ADD CONSTRAINT sign_in_event_kind_check CHECK (kind IN (
    'signed_in', 'wrong_pin', 'locked', 'approval_wrong', 'approval_locked', 'signed_out_everywhere',
    'second_step_on', 'second_step_off'));
