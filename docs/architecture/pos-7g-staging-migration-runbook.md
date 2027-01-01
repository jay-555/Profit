# POS-7G.4 — Staging migration preparation
Decision: NO GO. The known hosted BhookDesk project is not verified isolated staging. Security commit 8dbd41d is confirmed on PR 168, all five checks failed. No database changes authorized.

## Entry criteria
Pin reviewed commit and approved package hashes. Require all five CI checks green, original hosted migration provenance or reviewed alternative reconciliation, isolated staging identity, verified backup restoration, approved legacy preservation mapping, security review, writer freeze plan and explicit execution approval. Record evidence outside source control if it contains secrets or business data. The JSON template is deliberately blocked. Offline checker tests completeness only, not authenticity; even a complete report requires manual review and never executes SQL.

## Ordered procedure after approval
1. Verify target identity and isolation; verify restore to separate target, compare catalog and aggregate counts. Capture preflight and baseline.
2. Stop legacy writers and disable new operational feature flags. Resolve open sessions through approved business process; do not close or delete automatically.
3. Recheck scoped dining lifecycle, legacy records, dormant grants and payment history. Review exact adopted objects; do not replay already installed DDL or repair history from names.
4. Generate reviewed versioned package for missing objects with explicit dependencies. Cashier permission activation requires dormant-grant guard; assignment cutover requires coordinated writer upgrade. Apply only approved packages using transaction boundaries and lock timeouts from reviewed migration plan.
5. Compare catalog and aggregate preservation, security gates, application compatibility. Keep feature flags off until verified smoke tests.
6. If any stage fails, stop. Roll back uncommitted transaction. For committed changes use reviewed restore/forward recovery plan, not blind destructive down scripts. Prevent writes until reconciliation; restore to separate target first. Record incident and evidence.
7. Independent reviewer signs off before controlled enablement.

## Current blockers
CI failures (logs previously unavailable), two hosted-only migrations with unknown original SQL, legacy order/KOT preservation decisions, isolated staging and restore proof, security candidate verification, package review, explicit approval. No hosted DDL, repair, backup download, new environment creation or activation in this phase.
