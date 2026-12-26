# Phase 11.2a — Calculation policy

Pure application-layer calculator, no API or persistence wiring. Version exclusive-line-half-up-v1. INR minor units, explicit per-line tax basis points, fixed bill discount allocated by gross using largest remainder with stable UUID tie break, service charge allocated by discounted net, tax on discounted net plus allocated service, half-up rounding per line. No final rupee rounding. This is a proposed arithmetic policy, not a GST compliance determination. Service charge must default to zero in future API and require lawful, approved policy; inclusive pricing, component-wise CGST/SGST/IGST, exemptions, percentage discounts and tax policy resolution remain unimplemented. Do not use aggregate tax as a substitute for required component rounding.

Tests cover mixed rates, modifiers, discount and service reconciliation, stable allocation, half-up, zero totals, invalid inputs, duplicates and amount bounds. CI not yet verified.

Phase 11.2b candidate SQL is deliberately pending: finalize component-level tax representation, receipt snapshots, operation idempotency and numbering before creating executable schema. No migration or hosted change. Phase 9.15/9.16 remain deferred and mandatory before activation.
