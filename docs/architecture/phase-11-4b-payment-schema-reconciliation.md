# Payment schema reconciliation

Repository candidate billing_foundation.sql already provides scoped bill FK, scoped operation uniqueness, request hash, positive bounded amount, method, reference, actor/time, RLS and client grant revocation. Bill events support payment_recorded. Tenant payment preferences already exist. No hosted catalog inspected or modified.

Missing: cash_tendered_minor, cash_change_minor, original resulting bill version and replay result evidence. Proposed additive candidate (not executable in this document): require cash tender between credited amount and 100000000000, change = tender - amount; noncash tender null and change zero. Persist resulting bill version and original remaining balance (zero for 11.4); link payment to matching audit version, validate existing rows before adding constraints. Never fabricate historical tender or replay data. Reconcile populated legacy payment rows separately if present. Preserve existing scoped keys and RLS. No new client grants. Use separate candidate SQL and disposable clean/populated rehearsal before repository implementation.

PaymentCalculator validates positive bounded total, zero previous ledger amount, exact full balance, enabled known method, bounded cash tender and no cash fields for noncash. It is pure; repository must independently validate state, scope, currency, reference, idempotency and version. Replay precedes fresh-payment calculation after reauthorization. No partial payments or zero settlement in 11.4.

21 parameterized test cases added; execution pending. Phase 11.4b schema implementation remains pending; next 11.4b.2 additive candidate and disposable rehearsal. Dependency audit remains blocking. No hosted migration or feature activation.
