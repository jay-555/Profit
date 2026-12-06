# Phase 8.5a — dining session table assignments

One session may occupy multiple physical tables. Each assignment is a historical interval; transfer releases source and assigns destination without changing session ID. Merge means attaching available tables to one active session, not combining two occupied sessions or their orders. Release moves a table to cleaning. Guest count is session-wide, not per table.

## Cutover
Candidate SQL only. Stop all legacy writers/readers during cutover. Apply prerequisite dining integrity and live dining foundation, validate existing status/session consistency, backfill assignments, verify one active assignment per occupied table and none for closed sessions. Deploy assignment-aware repository for ALL list/detail/open/close/ready/transfer operations atomically with schema activation. Legacy dining_sessions.table_id remains original table provenance; remove its open-table unique index only in coordinated cutover, otherwise a transferred session blocks reopening its original table. Do not enable partial rollout. No schema applied.

## Transaction contract
Lock active tenant/outlet/actor then affected physical tables in deterministic ID order, then operational rows and session/assignment rows consistently. Revalidate all versions, status, scope and capacity after locks; session-wide changes must serialize with transfer/merge/release. Transfer to available destination only, same outlet, sufficient capacity for resulting group; release source and mark cleaning, destination occupied, increment both versions. Merge adds available table; release requires remaining capacity and at least one active table. Close releases all active assignments and marks all tables cleaning atomically. Open creates session and first assignment atomically. Never retry ambiguous mutations automatically. Future order/billing gates required.

Composite foreign keys and partial unique index enforce scope and one active assignment per table. They do not enforce session openness, aggregate capacity, temporal overlap of historical intervals or status consistency; repository transactions and verification required. RLS enabled and client grants revoked; effective backend/client grants must be audited. No role activation.

## Verification required
Disposable database: backfill open/closed sessions, duplicate active assignment rejection, cross-tenant/outlet FK rejection, invalid release timestamps, history retention, direct client access denial, rollback, concurrent transfer/open/close, reopen original table after transfer. No SQL or build tests executed. Phase 8.5b must implement coordinated repository cutover and transfer before enabling this candidate.
