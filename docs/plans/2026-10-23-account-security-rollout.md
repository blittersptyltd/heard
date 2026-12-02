# Account security rollout

Scope: finish BLI-1436 using the existing email recovery, authenticator/SMS MFA,
backup-code and Matrix gateway implementation. Brad requested activation on
23 October 2026. MFA remains optional per account, as originally approved.

## Authentication boundary

`matrix.heardme.app` belongs to `heard-auth-gateway` on Railway. The gateway
proxies ordinary Matrix requests to `http://tuwunel.railway.internal:8008` and
sends password login through `https://heardme.app/api/auth`. The unversioned
`/_matrix/client/versions` discovery endpoint must remain available to SDKs.

Credential issuance, password changes, legacy reset routes and Synapse admin
routes are denied publicly. Only the shared server-side `AUTH_GATEWAY_KEY`
allows the web service's privileged requests through. Tuwunel must have no
custom domain, Railway service domain or TCP proxy once security is enabled.
The key is a sensitive production variable in Vercel and stays in Railway's
gateway environment; never put it in browser configuration or this repository.

## Recovery and enrollment

Resend delivers codes to a previously verified recovery email. Kudosity
delivers SMS codes. Authenticator enrollment uses TOTP. MFA-protected accounts
also require their factor or a single-use backup code when resetting a password.
Database row locks consume proofs atomically and reject replays and stale policy.
Password reset requests retain existing Matrix devices (`logout_devices: false`).

Activation does not verify an email or enroll MFA on anyone's behalf. Existing
accounts must visit Account security and prove the current password, verify
their email, and enroll their chosen factor. An existing account with a forgotten
password and no verified recovery email needs a separate support recovery step;
an email typed into the public reset form is not proof of account ownership.

### One-time operator recovery

Brad confirmed that the operator password was forgotten while a device remained
signed in. A separate `POST /api/operator/recovery` support endpoint is disabled
unless `OPERATOR_RECOVERY_ENABLED=true` and account security is enabled. It
requires a dedicated temporary `OPERATOR_RECOVERY_KEY` (at least 32 characters)
in the `x-heard-recovery-key` header. Keep it off the Matrix gateway. It accepts only a configured operator,
and rejects any account with an existing email, phone, MFA factor or backup codes.
A browser access token does not authorize this endpoint.

An approved request is audited and rate limited, creates an expiring challenge,
and sends its code through the configured email provider. The returned reset URL
contains only the challenge identifier, never the code. The recipient chooses
their password in the browser. Only successful atomic proof consumption verifies
the email; an incorrect, expired, used or stale challenge cannot change it or the
password. Existing sessions are retained. Disable the temporary flag after the
support request; an already-issued challenge can still be completed normally.

## Cutover order

1. Check provider configuration, migrations, unit tests, gateway tests, browser
   contracts, TypeScript/lint and rollback-only SQL proof assertions.
2. Verify private upstream connectivity. Copy the existing gateway key to Vercel
   as a production-only sensitive variable and redeploy with security disabled.
3. Verify the gateway's trusted callback can authenticate and rejects bad passwords.
4. Move the existing `matrix.heardme.app` domain to the gateway; update its
   VentraIP CNAME and verify valid TLS, health, discovery and credential-route denials.
5. Remove the direct Tuwunel Railway domain. Confirm no other public routes exist.
6. Set `AUTH_SECURITY_ENABLED=true` in production and redeploy. Verify the public
   capability endpoint, recovery response and authenticated settings behavior.
7. Complete user-controlled recovery-email and MFA enrollment, then verify actual
   delivery and login/reset with that account. Mocked UI tests alone do not prove delivery.

If activation fails, turn account security off while investigating. After any
account enrolls MFA, never restore direct password routes as a rollback: that
would bypass the user's enrolled factor. Keep the gateway in place.

## Findings during cutover

The existing gateway denied `/_matrix/client/versions` because its generic
client-path guard required a version prefix. Fixed discovery for GET/HEAD and
added regression coverage while retaining unversioned credential-route denial.
