# WTR-5.4 — Waiter mobile rounds

At 767 px and below the waiter workspace provides Menu, Rounds and selected order shortcuts. Selecting a round moves focus to its details. The cart count belongs only to the selected draft. Confirmed rounds remain read-only and show their existing kitchen status. The round list uses order identifiers and status because the paged response does not provide a reliable chronological round number.

Add another round requires a selected confirmed order, verified kitchen tickets, fresh session data, no existing draft or completed order, a complete first page and create/update access. The API remains authoritative for complete item coverage and billing eligibility. Pending creation takes the existing recovery path. A verified new draft clears menu filters without copying dishes or notes. Totals here are subtotals before taxes and discounts. Payable integration remains WTR-5.5.

The Angular regression checks the disabled action before dispatch and the empty, distinct draft after verification. The disposable 390 px browser scenario exercises focus, touch target size, overflow and a second unpaid cart. It cancels that unused cart through the owner API before the two-waiter race. The complete browser scenario requires the isolated activation fixture. Production routes and permissions remain unchanged.
