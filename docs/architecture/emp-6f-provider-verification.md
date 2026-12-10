# EMP-6F — provider and authentication validation

Offline tests exercise the existing Supabase invite HTTP contract using an in-memory handler: exact redirect and recipient, server-only secret and legacy JWT headers, configuration rejection, malformed/mismatched success response, redirects, HTTP failures, rate limits, transport failures and no retry. Existing users with missing SMTP config fail before any Auth call. No actual provider or SMTP connection.

The acceptance UI binds reviewed invitation data to the authenticated user, strips callback query/fragment credentials after initialization, handles accept errors inline, and offers existing account password recovery via the existing reset flow (then reopen original app invitation). No automatic reset or email send. An orphaned unconfirmed account may still require administrator-assisted recovery; do not delete/recreate it automatically.

## Live staging checklist (not performed)
- Confirm allowlisted HTTPS callback and reset-password URLs, invite email template and configured OTP lifetime; check the application link remains intact after provider redirect.
- Verify separate test accounts for new, existing and orphaned/unconfirmed recipients. Verify password setup, expired/replayed links, wrong account, cancellation, replacement, stale session and least-privilege landing route.
- Use isolated SMTP test mailbox and verify STARTTLS, sender authorization, bounce and ambiguous timeout handling; do not use real employee addresses.
- Confirm server-only secret credentials, no token/link or password logging, no unintended membership before explicit acceptance.
- Verify all gates remain disabled outside explicitly approved staging test.
References: https://supabase.com/docs/guides/auth/users ; https://supabase.com/docs/guides/auth/redirect-urls ; https://supabase.com/docs/guides/auth/passwords . Changelog endpoint unavailable during review.
