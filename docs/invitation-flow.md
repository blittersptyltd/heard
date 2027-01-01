# Invitation requests and direct invitations

## Audit and resulting flow

Previously, `/signup` advertised email invitations but still asked uninvited visitors for a legacy code. The admin page also offered reusable code creation, while the member invitation dialog already sent email links. There was no public application queue.

- `/signup` without a token now requests a name, email address and “Why I should be invited”. It does not collect a password until the invitation is approved.
- `/operator` shows **Invite requests** near the top, with **Needs attention** and **Reviewed** views, totals, pagination and refresh. Only exact Matrix IDs in `OPERATOR_USER_IDS` can read or review requests.
- **Approve and send invite** creates a one-use, seven-day invitation and calls Resend. **Decline** records the decision without sending an email.
- Approval and invitation creation are atomic. A two-minute send lease stops concurrent approvals. A failed/uncertain send stays in Needs attention. Retrying within 23 hours reuses the same link and Resend idempotency key; later retries revoke the previous link and issue a fresh one. An interrupted process is retryable after the lease expires. “Invitation sent” means Resend accepted the message, not confirmation that it reached the inbox.
- The public endpoint normalizes email addresses and deduplicates requests without revealing existing entries. Repeated submissions cannot overwrite a pending/approved/declined application. An expired, unused emailed invitation can be requested again.
- There are three submissions per IP per hour and ten per day, enforced under a database lock. Only salted IP hashes are stored; attempt records older than one day are pruned on submission.
- Existing `?invite=` and legacy `?code=` links still open account creation without showing a code field. Invalid/expired link errors offer a new invitation request. Existing registration, encryption setup and recovery-key onboarding remain in place.
- Admin direct invitations use the same email and SMS form as member invitations. Existing invitations remain available for revocation in a collapsed section. Compatibility APIs for old code clients remain; no new code-entry or reusable-code creation UI is promoted.

## Direct SMS invitations

Members and administrators can choose **SMS** in **Invite someone**. Choose the country for a local mobile number or paste a number starting with +. The form previews the international destination. The recipient opens the single-use link within seven days and chooses a username and password. No email address is needed. Public requests for an invitation still use email.

The server uses the enabled SMS service in **Email and SMS** and the configured `ACCOUNT_SECURITY_APP_URL`. Provider charges can apply. A successful response means the provider accepted the text. The recipient number is sent to that provider, and Heard keeps it out of the invitation and rate-limit records. The number is never added to the recipient’s security settings.

Both channels share the limit of 20 new direct invitations per member in 24 hours. SMS also limits attempts to 20 per sender in a day and three per destination in a day, with a minute between texts to a number. Retries with the same request ID and destination reuse the link for up to 24 hours while valid. An uncertain provider response may still have resulted in a text, so check with the recipient before retrying.

## Email

Member invitations and admin-approved requests share the enabled email service. Supabase is storage only; no Supabase Auth email API is used.

Production requires the configured app origin `https://heardme.app` and a Resend sender on `@heardme.app`. The currently configured sender was verified read-only as `hello@heardme.app`, enabled. The shared template uses `Heard <hello@heardme.app>`, a Heard logo, neutral warm styling, a Join Heard button, plain-text alternative, and reply-to `support@heardme.app`. Applicant reasons are never included in emails. Never derive invitation URLs from incoming Host headers.

## Deployment and verification

Apply `supabase/migrations/20261126084129_invite_requests.sql` before deploying the app. It adds the service-only request queue and atomic submission/review/finish functions; it does not send email or change existing invitations. RLS is enabled and public/anon/authenticated grants are revoked. Requests and invitation tokens are excluded from public API responses and error logs.

Verification covers public validation/rate limits, operator authorization, failed-send handling, repeat approvals, interrupted attempts, expired invitations, SQL permissions, and the request → admin approval/retry → emailed signup UI at 320, 390, 820, 1180 and 1440px. SQL checks live in `supabase/tests/invite_requests.sql`. UI tests use synthetic applicants and mocked delivery; no live invitation is sent by the tests.

The queue is the admin inbox for these requests. It refreshes every minute and on window focus. There is no separate admin notification email or automated approval.
