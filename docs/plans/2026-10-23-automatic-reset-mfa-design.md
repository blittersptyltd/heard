# Automatic MFA detection during password recovery

The reset form asks users whether two-step verification is enabled even though the server already knows. Remove that choice. Verify the emailed code first, then show password fields and only the account's enrolled methods. Accounts without MFA see no factor prompt.

Use a separate `reset.verify` action rather than disclosing methods during reset initiation or interpreting a failed final reset as an MFA prompt. It atomically consumes the email proof before returning methods and a random continuation secret. Keep the original expiry, account version, and encrypted assisted-recovery payload. Final reset still requires atomic MFA authorization. Older clients retain their existing final-reset behavior.

Verify invalid, expired, stale and replayed email proofs reveal no methods, account security cannot change between verification and reset, and assisted recovery retains its email binding. Browser contracts cover no MFA, authenticator/backup, SMS, rejected verification, and restarting recovery without stale state.
