# Heard agent connectivity monitor

The production Vercel cron calls `GET /api/agents/monitor` every two minutes
using the existing cron bearer secret. The server checks the registered Matrix
device for each connector through the private admin route. It stores the last
activity time, missing-device count, failed-check count and incident state.
It never needs room access, a message, a decryption key or an agent login.

## Enrollment

Apply the monitor migration. As a database operator, insert one row in
`public.agent_connectivity_monitor` with a `targets` array. Each entry has
`name`, `host`, `user` (full local Matrix ID) and `device` (the connector's
case-sensitive device ID). Use the same host label for connectors on one
machine. Register Direct and Social devices separately. Update the enrollment
after re-pairing. Keep identifiers out of source control. There is no client
read policy. The server can only update operational fields.

Set `HEARD_MONITOR_TELEGRAM` as a production-only sensitive environment
variable containing a JSON object with string fields `token` and `chat`.
Use a private positive Telegram chat ID. Pass the value using secret input.
Deploy, verify readings, then enable `notifications_enabled` on the row.
To pause delivery while continuing to collect readings set that field false.

## Interpreting alerts

- A device inactive for five minutes is considered offline. With a two-minute
  schedule, expect an alert around five to seven minutes after last activity.
  Two consecutive missing-device responses also trigger an alert.
- If all enrolled devices on one host go stale, the alert groups them together.
  This suggests a host or network problem. It does not prove power loss.
  Activity does not establish that an underlying model can finish a reply.
- Two consecutive unsuccessful observations produce a check warning. A failed
  lookup preserves any open incident. A fresh reading clears an outage.
- Only changed incidents are sent. Telegram rejections leave the previous
  notification state in place for the next poll. A 90-second lease prevents
  overlapping cron runs. Notifications can repeat if storing a successful send
  fails. A failure of the scheduler or database itself requires independent
  monitoring.

Check the latest run without listing account or device IDs.

```sql
select checked_at, notifications_enabled, delivery_failed,
       jsonb_array_length(targets) as enrolled,
       (select count(*) from jsonb_each(observations) as o
         where (o.value->>'offline')::boolean) as offline,
       (select count(*) from jsonb_each(observations) as o
         where (o.value->>'errors')::int > 0) as check_errors
from public.agent_connectivity_monitor;
```

## Recovering a shared GrokBot host

Set `wakeOnOutage` to true on one target per host with an enabled, configured
GrokBot resume pilot for that exact user and device. Other connectors on the
same VM use the same host label. Remove the flag to return to ordinary alerts.
Observation mode disables both proactive wakes and Telegram.

When all devices on the host have stale activity, Heard asks the selected
resume routine to wake the VM. Device lookups that fail or return missing
devices do not qualify. If the devices straddle the inactivity threshold
by less than a minute, Heard waits one poll to distinguish a shared outage.
The monitor reuses the pilot's conditional claim, sync confirmation and
minute retry path without advancing the message cursor. A recent send
within 150 seconds prevents a competing wake. No chat message is created.

The selected device's observation records the attempt time and initial
result in `wake` while the VM is inactive. After at least 90 seconds, the
next scheduled sample reports any connectors still down. Automatic recovery
before that sample stays silent. An unresolved outage does not start another
wake cycle until a device has been seen online again. Other hosts, isolated
agent failures and monitor errors retain their ordinary alert logic.
