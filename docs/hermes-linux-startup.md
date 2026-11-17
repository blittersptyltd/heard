# Hermes and Heard after Linux startup

SDK 0.3.19 keeps `heard-hermes run` alive while the selected local gateway or Bot Chat is unavailable. It checks readiness with backoff (1, 2, 4, 8, 16, then 30 seconds indefinitely). It resumes the existing connection once ready. It never starts a gateway, registers another account, pairs again, or clears queued work. SIGTERM/SIGINT stops waiting and releases the connector lock.

Malformed configuration, rejected credentials, ambiguous Bot Chats, missing Python/imports and unsupported gateway capabilities remain actionable failures. The log identifies the failing stage without printing credentials or raw gateway diagnostics. `probe` and `pair` remain one-shot checks.

A live process waiting for Hermes is **not Online**. The existing encrypted control updates still establish readiness. This release adds no heartbeat or new presence protocol.

## One gateway owner

For unattended operation, use one Hermes-supported user gateway service serving the existing profiles. Inspect `hermes gateway install --help`, the installed gateway and its current owner first. On versions that support it, the user-service installation is:

```sh
hermes gateway install --start-on-login
```

Do not use `--system` for this user-service setup. When moving ownership from Desktop to systemd, use the installed Hermes ownership/handoff procedure; do not start another gateway alongside the Desktop-owned one. Desktop should attach to the existing owner. Keep all existing profile homes and Heard connection files.

Record the exact installed gateway unit name using the installer output and `systemctl --user list-unit-files '*hermes*'`. The examples below use `hermes-gateway.service`; replace it if your installation uses another name.

If the user manager must start at boot and remain after logout, enable linger for the service user and verify it:

```sh
loginctl enable-linger blitters
loginctl show-user blitters -p Linger
```

Use the actual service user, not root. Linger does not install, enable or configure the gateway itself. See [loginctl](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html#enable-linger%20USER%E2%80%A6).

## Keep the existing Heard services

Upgrade the SDK installation used by each service to 0.3.19 or later. Inspect each unit's `ExecStart` with `systemctl --user cat <unit>` so an upgrade to a different Node/npm installation does not leave the service running the old SDK. Preserve the existing absolute Node/script paths, `run --connection` path, private storage, keys and service environment. One connector owns each storage directory.

For each existing Heard unit (for example Chez, Elon and Kenny), use `systemctl --user edit <unit>` to add:

```ini
[Unit]
Wants=hermes-gateway.service
After=hermes-gateway.service
StartLimitIntervalSec=0

[Service]
Restart=always
RestartSec=10
```

`After=` orders startup; it does not prove that the gateway socket or Bot Chat is ready. The connector's own readiness loop handles that gap. `Wants=` starts the existing gateway service with the connector. Do not add a second gateway launcher in `ExecStartPre`.

Disabling the start rate limit prevents a finite burst from leaving a connector permanently stopped after a slow boot or a separate network failure. Persistent configuration errors still need an operator fix. See [systemd unit start limits](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html#StartLimitIntervalSec=interval).

Reload the unit definitions and clear an already reached limit. Replace `<unit>` with each existing Heard service name; do not create duplicate services:

```sh
systemctl --user daemon-reload
systemctl --user reset-failed <unit>
systemctl --user restart <unit>
systemctl --user status <unit>
journalctl --user -u <unit> -n 50 --no-pager
```

Verify that the existing gateway and connector services are enabled under the user manager (`WantedBy=default.target` for a new user unit). Do not rewrite working `ExecStart` entries just to add ordering/restart settings.

## Verify recovery

With no active task, start a connector before its gateway in a controlled maintenance check. It should log its readiness reason and retry interval, remain alive, and keep its connection files unchanged. Start the one gateway owner; the connector should resume without another invitation. Confirm Heard becomes Online and exchange a harmless test message. Test logout/reboot separately if unattended startup is required; do not report that verified from a process-only check.
