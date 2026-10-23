# Username or email login

Accept either a local username, local Matrix user ID, or verified recovery email in the existing login field. Resolve email only on the server through the verified `account_security.email` binding; never infer a username from the email's local part. Trim whitespace and normalize case consistently with enrollment. No public email lookup endpoint or database changes are needed.

After resolving the account, use the same canonical user ID for password checks, rate limiting, SMS challenges and MFA enforcement. Unknown/unverified emails receive the same authentication error as incorrect passwords. Signed-in identity and device ownership still come from the homeserver session. The existing username path remains unchanged.

Update the field label and test email normalization, unknown email rejection, shared account rate limits, authenticator and SMS enforcement, plus the mobile login form contract.
