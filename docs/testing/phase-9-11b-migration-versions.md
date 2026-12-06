# Phase 9.11b — Migration versions

Rename dining_tables from 20261205000003 to 20261205000004 without changing SQL, matching the hosted journal observed in 9.11a. Keep menu_management_v1 at 20261205000003. No hosted journal edits or migration execution. Databases that recorded dining_tables at 000003 will now fail explicitly and require individual reconciliation; do not automatically rewrite history.

The runner rejects duplicate file versions before connecting, validates names for matching journal versions, and no longer suppresses conflicting inserts. Unknown journal versions are preserved (including hosted order_management_v1); this is not proof of schema equivalence. Concurrent runners may fail on conflict; deployment must serialize migration execution. Checksums, full baseline verification, V1 provenance and isolated clean/upgrade rehearsal remain later gates.

CI checks filenames and runs regression tests. No hosted mutation or feature activation. Keep integration PR #125 unmerged until release gates pass.
