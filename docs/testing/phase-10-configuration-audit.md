# Phase 10.8c — Configuration audit (NO GO)

Base API defaults: Orders:Enabled, Kot:Enabled, Realtime:LiveTablesEnabled, Realtime:OrdersEnabled, Realtime:KotEnabled and Database:AutoMigrate are false. Environment overrides must be reviewed independently; development currently overrides AutoMigrate to true and points at a named Supabase project. Do not start that profile against a hosted database without explicitly disabling automatic migrations and checking the connection.

| Orders | Kot | Realtime:KotEnabled | Kitchen HTTP | Kitchen notifications |
|---|---|---|---|---|
| false | any | any | 503 for authorized requests | off |
| true | false | any | 503 | off |
| true | true | false | allowed subject to authorization | off |
| true | true | true | allowed subject to authorization | on subject to subscription authorization |

Missing or malformed kitchen flags are treated as disabled. The Angular environments currently have no kitchen capability flag; owner navigation and dispatch controls may remain visible while HTTP returns 503. Do not claim navigation is hidden or polling is disabled. A server-authoritative capability endpoint and UI gating remain follow-up work; frontend flags are not authorization.

Production API URL and Supabase frontend settings are placeholders in repository environments. Actual deployment overrides, secrets, CORS, database identity and effective flags are not verified. Never put database credentials or service-role keys in Angular configuration.

Activation sequence after all release gates: verify schema and backup, enable Orders, then Kot, then Realtime:KotEnabled independently after HTTP smoke tests. Emergency disable Kot and Realtime:KotEnabled on every API instance, verify authorized requests return 503 and no kitchen notifications are emitted; preserve committed tickets. Disabling flags does not undo in-flight transactions. No hosted configuration changed.

CI and effective environment verification pending. Phase 9.15 and 9.16 remain mandatory.
