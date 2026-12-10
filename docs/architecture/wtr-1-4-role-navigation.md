# WTR-1.4 — Focused waiter navigation

Waiter presentation shows only Live Tables and Menu, each independently gated by its existing effective grant. Live Tables remains the default landing; Menu is the fallback when table read is revoked, otherwise unauthorized. No fallback into POS or other hidden modules. Desktop rail/full and mobile drawer reuse the existing shell, outlet selector, account controls and focus handling.

Role selects the navigation layout, never authorizes a route or API. Existing direct-route guards and non-waiter navigation remain unchanged; a hidden link is not a security boundary. Explicit extra grants on a waiter membership are not revoked by this presentation change. No links to /waiter or /waiter/session are exposed while the workspace readiness gate is false. No reserved permission, database migration or hosted change.

Tests cover desktop/mobile waiter links, mobile drawer closure, missing/revoked effective grants, cashier/manager navigation and existing owner/staff coverage. WTR-1.5 must verify scope and stale session handling; dedicated workspace activation remains gated.
