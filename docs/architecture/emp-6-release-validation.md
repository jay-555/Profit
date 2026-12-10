# EMP-6A — employee release validation

PR #166 merged into dev at ffe0117fcce306eb8f526650dc342a3441de65ec. This follow-up adds a mandatory repository lifecycle integration fixture to disposable PostgreSQL CI, including verified-email/password stand-ins in the disposable Auth schema. The fixture exercises actual repository transactions, duplicate operations, tenant and role/outlet scope, recipient checks, concurrent acceptance, employee details concurrency, audit, inactive membership and uncertain delivery/cancellation/replacement, role revision drift. No network/email or hosted database use. Existing TRX gate requires all seven fixtures to pass exactly once. CI pending. This is not a full Supabase Auth or SMTP simulation; HTTP authorization, browser coverage, callback verification, final migration provenance, provider recovery and staging sign-off remain outstanding. Keep all employee flags disabled. No hosted changes.

## EMP-6B — HTTP security
Adds real ASP.NET Core test host with signed fixture JWTs and actual disposable repositories. Checks anonymous/expired tokens, missing/foreign scope, staff denial, owner role escalation, disabled creation and send, stale version, foreign history, recipient-only acceptance without membership, and deactivation using the same identity. Delivery is simulated by a database fixture only. Mandatory TRX count eight. Expired overrides, provider callback and browser coverage remain pending. No hosted changes.

## EMP-6C — browser release gate
Five mandatory Playwright scenarios cover pending invitation creation with dynamic role UUID and outlet, cancellation/audit, ambiguous creation retry with identical operation at 390px, disabled flag preserving legacy add, explicit recipient acceptance without tenant header, and wrong recipient rejection. Browser fixtures intercept API traffic; no real Supabase or SMTP calls. The existing browser result verifier requires all five scenarios exactly once without retry or skip. New-account password setup and real provider callback are not exercised here; browser results pending. All production gates remain off.

## EMP-6D — lifecycle and audit foundation
Adds owner-scoped member event history (latest 100, no sensitive payload), including accepted invitation, membership/permission changes, details changes and transactional audit of subsequent outlet replacement. Closed invitation replacement prefills name/email and currently assignable role, requires explicit selection of current outlets and optional mobile, creates fresh UUID through existing create API; old link remains closed. No automatic resend. Repository fixture adds history assertions. Reload recovery of unsaved request, comprehensive audit UI/browser tests and employee summaries remain outstanding; CI pending. No hosted changes.

## EMP-6E — migration rehearsal reconciliation
Deterministic hash-tagged employee candidate package with prerequisite/Auth column and partial-schema checks; populated staff/outlet upgrade fingerprints, atomic rollback, replay refusal and security recheck. Existing CI runs the enhanced rehearsal. See emp-6e-migration-runbook.md for hosted release sequence. No final versioned migration yet: prerequisite provenance and CLI generation remain mandatory. CI pending.

## EMP-6F — offline provider verification
Adds isolated HTTP provider contract tests, stricter Auth base URL validation, existing-account recovery guidance and identity-bound acceptance review. Live SMTP, provider callbacks and actual password recovery remain staging gates. See emp-6f-provider-verification.md. CI pending; no live emails or flag activation.

## EMP-6G — staging validation foundation
Merged current dev POS changes preserving combined browser and database gates. Explicit false employee flag defaults, expired override and owner-only audit HTTP regression assertions, and staging evidence checklist. No hosted deployment or real provider calls; fresh CI pending. See emp-6g-staging-validation.md.
