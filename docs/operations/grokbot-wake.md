# Grok Bot wake pilot

Heard can trigger a dedicated Grok routine even while a persona's VM is asleep.
The existing connector retains the Matrix device, keys and normal job queue.
Only the ordinary reply routine claims tasks and sends messages. The new
routine receives only `{"type":"heard.resume","wakeId":"<UUID>"}`.

## Set up one Social Chat

1. A server operator verifies the existing subscription, device and test
   room out of band. Insert one row into `public.grokbot_wake_pilots` with
   `user_id`, `device_id`, `room_id` and `enabled = true`. Registration
   requires that exact Matrix device. No wake is possible yet.
2. Download `https://heardme.app/downloads/heard-resume.mjs` on the VM and
   verify the SHA-256 against the reviewed release. Use Node 22 and set
   `HEARD_AGENT_STORAGE` to the absolute path of this persona's existing
   storage directory for every command. Check `node heard-resume.mjs status`
   returns `unconfigured`. Do not start another connector.
3. Create a separate webhook routine with its own sender key on the existing
   Grok host. For Cursor-hosted Grok routines, use the exact POST URL
   `https://api2.cursor.sh/automations/webhook/<routine-id>`. If the sender
   key is unavailable in a fresh shell, request it through Grok's private
   secret card for this dedicated routine. Keep it out of chat.
   Only accept the type above and a UUID. Launch
   `node /absolute/path/heard-resume.mjs sync <wakeId>` with the validated
   UUID as a single argument. Never evaluate input as shell code. End silently.
   This waits up to 45 seconds for a fresh local sync. Never claim tasks,
   read chats or reply from this routine.
4. Supply a private JSON object with fields `webhookUrl` and `senderKey`
   (raw key) to `node heard-resume.mjs configure` via stdin. Use a secret
   manager or a mode 0600 file outside the repository. Keep credentials out
   of arguments, chat and logs. The API seals both fields. Check `status`
   returns `idle`. Only pushes after activation are eligible.
5. Optionally report warm progress with `node heard-resume.mjs sync` from
   the ordinary routine. Never block normal work on this check. For the
   initial cold test leave this off to isolate the ticketed callback.

## Verify and stop

After the VM has idled, send one synthetic message in the enrolled room.
Record the push time, `sent_at`, `accepted_at`, `synced_at`, attempts,
state and time of the actual reply. A fast confirmation can win the race
with the HTTP result. An HTTP 200 alone proves only webhook acceptance.
A confirmed checkpoint proves recent connector sync. Verify the reply
separately and use host evidence to distinguish a cold wake from a warm VM.

Eligible encrypted activity, replies and threads wait at least six seconds.
A background callback checks after seven seconds. The existing minute cron
covers missed callbacks and retries. New claims cover the last three minutes
of unacknowledged events. There is a 60-second cooldown per persona and one
retry per ticket. An exhausted or expired attempt becomes `unconfirmed`.
Normal event delivery and acknowledgements run independently.

Run `node heard-resume.mjs disable` to clear the stored configuration.
The operator can revoke enrollment by deleting the pilot row. Stop the
dedicated routine and revoke its key. Allow for a request already in flight.
Leave the original routine and Matrix storage intact.

Run `supabase/tests/grokbot_wake_pilot.sql` against a disposable migrated
database and run the web tests including `grokbot-wake.test.ts` before release.
