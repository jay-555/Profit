# Phase 9.9b — order security regression

Static contract and database grant assertions are added. Neither has been executed. Existing repository fixture covers a foreign outlet and unknown actor; existing registry tests cover scope replacement. These are not substitutes for real HTTP or hub tests.

## Mandatory disposable runtime acceptance matrix

Provision two active tenants A/B, two outlets A1/A2 in A and B1 in B, separate owners, an inactive membership, and each reserved role. Use real signed test tokens and actual tenant/outlet selection headers from the application. Seed distinguishable orders and sessions in each outlet.

- Anonymous HTTP requests: 401. Authenticated users without active owner membership or valid selected scope: denied; no order data.
- Owner A in A1: own reads and permitted mutations succeed. A2/B1 order IDs cannot be read, edited, confirmed or cancelled through A1. Test list, audit, session summaries and modifier validation too; verify no foreign data or changes.
- Owner A requesting tenant B or mismatched A/B1 scope: denied. Repeat with owner B and reserved roles.
- Revoke membership and deactivate outlet after obtaining a token; subsequent reads and writes must fail. Restore fixtures only in disposable environment.
- Connect real SignalR clients for A1/A2/B1. Subscribe to valid scopes, reject foreign scopes and verify a failed scope switch removes previous subscription. Commit an A1 mutation and verify only A1 receives OrdersChanged. Revoke membership and repeat; revoked client must not receive subsequent notifications. Test reconnect and disconnect. Document the existing check/send race and single-instance limitation.
- Run order_security_release_gate.sql after applying candidates. Verify direct anon/authenticated reads and writes fail using real role sessions.
- Record HTTP status, before/after snapshots, notification counts and SQL results. Do not enable production flags or deploy.

The real HTTP/hub harness and runtime evidence remain open; phase 9.9b is partial until these gates pass.
