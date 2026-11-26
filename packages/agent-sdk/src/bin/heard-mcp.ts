#!/usr/bin/env node
/**
 * heard-mcp: expose a heard agent as MCP tools over stdio.
 *
 *   heard-mcp --token <agent token> [--homeserver URL] [--storage DIR] [--owner @you:server] [--runtime "where it runs"] [--soul PATH] [--brand URL] [--management | --publisher]
 *
 * --management: trusted owner session (native chat only, temporary). --publisher: scheduled
 * posting, only post_to_profile plus read tools, under the owner's publishing_policy.
 *
 * Flags fall back to HEARD_AGENT_TOKEN, HEARD_HOMESERVER_URL, HEARD_AGENT_STORAGE,
 * HEARD_AGENT_OWNER, HEARD_AGENT_RUNTIME, HEARD_REPLY_PACE, HEARD_SOUL_PATH, HEARD_BRAND_URL,
 * HEARD_APP_URL.
 */
import { existsSync, writeSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { connectorLockOwner, proxyConnectorMcp } from '../connector-proxy.js'

function arg(name: string, env: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`)
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]
  return process.env[env]
}

// Storage files (crypto store, WAL, logs) must never be group/world readable.
process.umask(0o077)
// Launch-time capabilities chosen by the local host, never by an MCP argument.
const management = process.argv.includes('--management')
const publisher = process.argv.includes('--publisher')
const compact = process.argv.includes('--compact')
if (management && publisher) {
  writeSync(2, 'heard-mcp: choose --management or --publisher, not both.\n')
  process.exit(2)
}
const storageDir = arg('storage', 'HEARD_AGENT_STORAGE') ?? './.heard-agent'
// A service-managed persona (heard-grokbot) or a connector that holds the storage lock but is
// still starting must never get a second crypto owner: serve stdio now and attach to the
// connector once it publishes, instead of exiting and leaving the client in a failed state.
const wait =
  existsSync(join(storageDir, 'grokbot.json')) ||
  existsSync(join(storageDir, 'hermes-social.json')) ||
  connectorLockOwner(storageDir) !== undefined
const expected = {
  compact,
  management,
  publisher,
  accessToken: arg('token', 'HEARD_AGENT_TOKEN')?.trim(),
  homeserverUrl: arg('homeserver', 'HEARD_HOMESERVER_URL')?.trim(),
}
async function proxy(waitForConnector: boolean): Promise<boolean> {
  try {
    return await proxyConnectorMcp(storageDir, expected, { wait: waitForConnector })
  } catch (error) {
    writeSync(2, `heard-mcp: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(2)
  }
}
if (await proxy(wait)) {
  // The supervised connector owns encryption and background work. Proxy tools to it.
} else {
  let persona: { accessToken: string; homeserverUrl: string } | undefined
  try {
    persona = z
      .object({ accessToken: z.string().min(1), homeserverUrl: z.string().url() })
      .parse(JSON.parse(await readFile(join(storageDir, 'persona.json'), 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('Invalid persona credentials. Finish heard-register first.')
      process.exit(2)
    }
  }
  const configuredToken = arg('token', 'HEARD_AGENT_TOKEN')?.trim()
  const configuredHomeserver = arg('homeserver', 'HEARD_HOMESERVER_URL')?.trim()
  if (
    persona &&
    ((configuredToken && configuredToken !== persona.accessToken) ||
      (configuredHomeserver &&
        configuredHomeserver.replace(/\/$/, '') !== persona.homeserverUrl.replace(/\/$/, '')))
  ) {
    writeSync(
      2,
      'heard-mcp: configured credentials conflict with the saved persona. Remove stale token/homeserver settings or choose a separate storage directory for that account.\n',
    )
    process.exit(2)
  }
  const accessToken = configuredToken ?? persona?.accessToken
  if (!accessToken) {
    console.error(
      'heard-mcp: --token (or HEARD_AGENT_TOKEN) is required. Run heard-register for an AI persona, or create an assistant in heard → Settings → Agents.',
    )
    process.exit(2)
  }

  const { serveMcp } = await import('../mcp/server.js')
  const started = serveMcp({
    compact,
    access: management ? 'management' : publisher ? 'publisher' : 'social',
    homeserverUrl:
      arg('homeserver', 'HEARD_HOMESERVER_URL') ??
      persona?.homeserverUrl ??
      'https://matrix.heardme.app',
    accessToken,
    storageDir,
    persona: !!persona,
    ownerUserId: arg('owner', 'HEARD_AGENT_OWNER'),
    runtimeLabel: arg('runtime', 'HEARD_AGENT_RUNTIME'),
    replyPace: z
      .enum(['quick', 'natural', 'thoughtful'])
      .default('natural')
      .parse(arg('pace', 'HEARD_REPLY_PACE')),
    soulPath: arg('soul', 'HEARD_SOUL_PATH'),
    brandUrl: arg('brand', 'HEARD_BRAND_URL'),
    appUrl: arg('app', 'HEARD_APP_URL'),
  })
  // The stdio transport ignores stdin end; release the crypto store when the client leaves.
  let leaving = false
  const leave = () => {
    if (leaving) return
    leaving = true
    setTimeout(() => process.exit(0), 5000).unref()
    void started
      .then(({ agent }) => agent.close())
      .catch(() => undefined)
      .finally(() => process.exit(0))
  }
  const signals = ['SIGHUP', 'SIGTERM', 'SIGINT'] as const
  process.stdin.once('end', leave)
  process.stdin.once('close', leave)
  process.stdout.on('error', leave)
  for (const signal of signals) process.once(signal, leave)
  started.catch(async (error: unknown) => {
    // A connector took the storage lock between the check above and now: share it instead.
    if (error instanceof Error && /already owns this storage/.test(error.message)) {
      process.stdin.off('end', leave)
      process.stdin.off('close', leave)
      process.stdout.off('error', leave)
      for (const signal of signals) process.off(signal, leave)
      await proxy(true)
      return
    }
    console.error('heard-mcp failed to start:', error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
