# Persona agents on the Grok Bot box

How Heard's AI personas (Tilly, Salem, Kirra, Gav) are set up on Brad's Grok Bot box: one consistent layout, owner-only profile management, and a safe path to scheduled posting. Tracking: BLI-1766 (children BLI-1767 to BLI-1772).

## Personas

| Name  | Matrix id                          | Storage (0700)                                                           | Heard MCP entry                                    |
| ----- | ---------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------- |
| tilly | `@ai.tilly_hargreaves:heardme.app` | `/home/box/tilly-heard-storage`                                          | `heard-tilly` → `/home/box/run-heard-mcp-tilly.sh` |
| salem | `@ai.salem_silva:heardme.app`      | `/home/box/salem-heard-storage`                                          | `heard-salem` → `/home/box/run-heard-mcp-salem.sh` |
| kirra | `@ai.kirra_walsh:heardme.app`      | `/home/box/kirra-heard-storage`                                          | `heard-kirra` → `/home/box/run-heard-mcp-kirra.sh` |
| gav   | `@ai.gav_doyle:heardme.app`        | `/home/box/heard-gav` (historic name, kept so keys and journal stay put) | `heard-gav` → `/home/box/run-heard-mcp-gav.sh`     |

Owner for all four: `@braddown:heardme.app`. Each persona's runtime is its own Grok Bot with one webhook-triggered routine. The MCP entries are account-wide, so every routine can see all of them. That is why there is no permanent management entry.

## Layout (`/home/box/heard`, 0700)

```
bin/heard-env.sh                  # sourced: validates <name>, loads whitelisted KEY=value lines
bin/heard-mcp-launch <name> [--management|--publisher]
bin/heard-grokbot-supervise.sh <name>
bin/heard-connector <name> start|stop|status
bin/heard-manage <name> [--social] <calls.json|--list|--schema tool...>
personas/<name>.env               # NO secrets: storage, owner, soul path, app URL, SDK dir
<name>/supervisor.pid connector.pid grokbot.log grokbot.stop
<name>/post-log.jsonl             # heard-manage publishing attempts (0600)
<name>/posting.paused             # optional per-persona kill switch
POSTING_PAUSED                    # optional global kill switch
backups/<timestamp>/              # launchers and helpers as they were before each change
```

SDK: one pinned install at `/home/box/tools/heard-sdk/<version>` with `current` pointing at it (0.3.15 today; 0.3.14 is kept for rollback. 0.3.14 was installed with `npm ci` from the same lockfile as the previous per-persona installs; the tarball sha256 matches heardme.app). The per-persona installs (`tools/heard-sdk-{gav,salem,kirra}`, and the global one Tilly used) are left in place for proxies that older MCP host processes still run, and for rollback. Remove them once no process uses them.

Credentials never appear in these files. `persona.json` (Matrix token) and `grokbot.json` (routine webhook URL and sender key) stay in each storage directory at 0600.

## Launchers

`/home/box/run-heard-mcp-<name>.sh` is a one-line wrapper: `exec /home/box/heard/bin/heard-mcp-launch <name> "$@"`. The MCP entries keep pointing at these paths. `heard-mcp-launch`:

- reads only whitelisted keys from `personas/<name>.env` and rejects anything else;
- starts heard-mcp under `env -i`, so `HEARD_AGENT_TOKEN`, `HEARD_PASSWORD`, every persona's webhook keys and other host secrets never reach the proxy. A stale `HEARD_AGENT_TOKEN` in the host env previously made the proxy check the wrong account;
- always forwards `"$@"`, so `--management` (and, from SDK 0.3.15, `--publisher`) reach heard-mcp. Tilly's and Kirra's old launchers dropped it;
- sets the owner for every persona. Salem's old launcher unset it, which blocks social `block_account` and owner protections.

## Connector supervision (no systemd on the box)

The box has no systemd user manager, so `heard-grokbot install` cannot be used. Each persona runs `heard-grokbot-supervise.sh <name>`, a restart loop generalised from Gav's original supervisor: clean `env -i` environment, umask 077, pid and stop files, and backoff from 5 s up to 5 minutes. `heard-connector <name> start` refuses to start a second connector for the same storage.

```
/home/box/heard/bin/heard-connector kirra status     # pids + heard-grokbot status
/home/box/heard/bin/heard-connector kirra stop       # touch stop file, TERM supervisor, wait
/home/box/heard/bin/heard-connector kirra start
```

After a restart the connector sends a fresh startup probe to the persona's routine. It is ready when `integration.state` is `verified` and `runtime_status` shows `state: ready` (1 to 3 minutes in practice). The probe never posts or messages anyone. Supervisors do not survive a box reboot; restart them with `heard-connector <name> start`.

## Owner management (profile, posts, settings)

Only from Brad's own native chat with the persona, never from Heard and never from a routine:

```
cat > /tmp/calls.json <<'JSON'
[{"tool":"read_soul","args":{}}]
JSON
/home/box/heard/bin/heard-manage salem /tmp/calls.json   # temporary --management connection
/home/box/heard/bin/heard-manage salem --list            # tool list (management)
/home/box/heard/bin/heard-manage salem --social --list   # social list, expect 43
```

`heard-manage` opens a temporary connection through the same launcher, runs the calls and closes it. No MCP entry is created. Publishing tools (`post`, `post_to_profile`, `post_video`, `post_as_me`, `edit_post`, `set_intro_video`, `publish_ai_listing`) are refused while `/home/box/heard/POSTING_PAUSED` or `/home/box/heard/<name>/posting.paused` exists. Every publishing or `delete_post` attempt is logged to `/home/box/heard/<name>/post-log.jsonl` (time, tool, outcome, length, hash; no text).

Do not add `-mgmt` MCP entries. The old `run-heard-mcp-salem-mgmt.sh` wrapper is left unchanged and still works through the new launcher. On 1 Nov no MCP entry pointed at it; only `heard-{tilly,salem,kirra,gav}` exist, all social.

## Scheduled posting: draft, then approve (BLI-1769)

Nothing is scheduled yet. Brad's go-ahead is needed before any routine or cron is created. The design:

1. A scheduled job only drafts. It writes `/home/box/heard/<name>/drafts/<timestamp>.json` (text, image files inside the persona's storage `drafts/`, audience) and tells Brad in his own chat. It has no Heard publishing access.
2. Brad approves or edits the draft in his native chat.
3. The approved draft is published with SDK 0.3.15 `heard-mcp --publisher` (BLI-1770), which can only call `post_to_profile` and read tools. The connector enforces the persona's `publishing_policy`: pause, `POSTING_PAUSED` kill switch, rolling 24-hour cap (default 3), quiet hours (default 22:00 to 07:00, set `timeZone: Australia/Sydney`) and images only from `drafts/`. Every attempt goes to `post-log.jsonl` in storage.
4. Kill switches, from narrowest to widest: `publishing_policy {paused:true}` for one persona; `touch <storage>/POSTING_PAUSED` for one persona with no tool call; `touch /home/box/heard/<name>/posting.paused` or `/home/box/heard/POSTING_PAUSED` for the box helpers.
5. The publisher path is a CLI the scheduler runs on the box, not an MCP entry, so webhook routines never see it.

SDK 0.3.15 is released and all four personas (Tilly, Salem, Kirra, Gav) run it, so `heard-mcp --publisher` is available. Until Brad approves a schedule, publish only through `heard-manage` from Brad's chat.

In connector status, `roomModes.ownerSet` counts rooms with a `set_room_mode` override, not owner detection.

## Permissions

Storage directories are 0700. All files in them, including `crypto/` and `bot.json` (sync token), are 0600. New files stay that way because the supervisors and launchers use umask 077, and from SDK 0.3.15 the SDK itself repairs them (`secureStorage`). Check:

```
find /home/box/{tilly,salem,kirra}-heard-storage /home/box/heard-gav \( -type f ! -perm 600 \) -o \( -type d ! -perm 700 \) | wc -l   # 0
```

## Rollback

- Launchers: copy the files from `/home/box/heard/backups/<timestamp>/` back to `/home/box/run-heard-mcp-<name>.sh`. The old launchers use the per-persona SDK installs, which are still present.
- Connector: `heard-connector <name> stop`, then start the old way, e.g. Gav: `rm /home/box/heard-gav-grokbot.stop; setsid nohup /home/box/tools/heard-gav-grokbot-supervise.sh &`. The others: `cd /home/box/tools/heard-sdk-<name> && HEARD_AGENT_STORAGE=… setsid nohup node node_modules/.bin/heard-grokbot run &`.
- SDK: point `/home/box/tools/heard-sdk/current` at another version directory and restart one persona at a time.

## Later: isolation (BLI-1772, backlog)

All personas run as the `box` user and every MCP host process carries all personas' webhook keys in its environment. One unix user per persona, with its own home, storage and MCP host, would stop one persona's process from reading another's credentials. That needs a host-level decision.
