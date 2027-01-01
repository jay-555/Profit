# Invoice numbering foundation

Read-only preview, no database writes or sequence allocation. Format PREFIX/YYYY/NNNNNN, prefix 1–4 ASCII alphanumeric characters, sequence 1–999999. This is a product-specific format restriction, not a statutory prefix restriction. Existing prefixes are not silently changed. Indian financial year starts April 1; default date is Indian Standard Time. Supported sample dates 2001–2099.

Before actual issuance, verify current CGST Rules 46 and 49 (CBIC https://cbic-gst.gov.in/), including unique consecutive serial numbers within a financial year, allowed characters and document requirements. Implement GST registration/series scope, transactional allocation, idempotency, immutable snapshots, cancellations and audit history with finalized checkout. This preview does not establish legal compliance.
