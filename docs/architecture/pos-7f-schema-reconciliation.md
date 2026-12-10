# POS-7F.2 — Migration ordering and reconciliation

Repository-only implementation. No hosted catalog inspection or DDL. The inventory order is unchanged. The existing phase 9 package must be applied atomically on a fresh disposable baseline; do not replay it on a partially installed hosted schema. Existing dining integrity/live/assignment candidates marked verify-and-adopt need exact catalog and provenance comparison before adoption. Names alone are insufficient. The legacy single-table index must be removed only after backfill and coordinated writer cutover.

Added a read-only disposable post-rehearsal catalog gate: expected scoped constraint names, types, validation and ordered local keys; dining FK target and cascade; payment audit FK target, deferral and delete behavior; exact partial assignment uniqueness; removal of old unique index; payment column type/nullability; absence of superseded role check; presence/enabled state of owner permission trigger. Existing security and constraint gates remain required. The new gate is not a complete schema fingerprint or hosted adoption certificate.

Hosted decision rules:
- Absent object and verified prerequisites: eligible for a separately reviewed versioned candidate.
- Exact compatible object plus verified provenance: consider adoption after review; do not replay CREATE/ALTER.
- Same name but incompatible definition, partial install, missing provenance or mixed stage: block and reconcile explicitly.
- Dormant financial grants: block activation, review all affected roles and overrides.
- Existing legacy payment history: block payment upgrade; never fabricate cash tender or replay metadata.
- Assignment cutover: require application maintenance window and verified historical assignment consistency.
- Do not run migration repair, db push, hosted DDL or enable financial feature flags from this phase.

Next POS-7F.3: populated upgrade/rollback including dormant grant and legacy payment rejection. Fresh CI pending. Prior browser unsaved-note regression remains separate until verified green.
