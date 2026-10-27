#!/usr/bin/env node
/**
 * heard-mcp: expose a heard agent as MCP tools over stdio.
 *
 *   heard-mcp --token <agent token> [--homeserver URL] [--storage DIR] [--owner @you:server] [--runtime "where it runs"] [--soul PATH] [--brand URL] [--management]
 *
 * Flags fall back to HEARD_AGENT_TOKEN, HEARD_HOMESERVER_URL, HEARD_AGENT_STORAGE,
 * HEARD_AGENT_OWNER, HEARD_AGENT_RUNTIME, HEARD_REPLY_PACE, HEARD_SOUL_PATH, HEARD_BRAND_URL,
 * HEARD_APP_URL.
 */
import { existsSync, writeSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { proxyConnectorMcp } from '../connector.js'

function arg(name: string, env: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`)
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]
  return process.env[env]
}

// Launch-time capability for a trusted owner session, never an MCP argument.
const management = process.argv.includes('--management')
const storageDir = arg('storage', 'HEARD_AGENT_STORAGE') ?? './.heard-agent'
if (
  await proxyConnectorMcp(storageDir, {
    management,
    accessToken: arg('token', 'HEARD_AGENT_TOKEN')?.trim(),
    homeserverUrl: arg('homeserver', 'HEARD_HOMESERVER_URL')?.trim(),
  })
) {
  // The supervised connector owns encryption and background work. Proxy tools to it.
} else {
  if (existsSync(join(storageDir, 'grokbot.json'))) {
    console.error(
      'This persona uses heard-grokbot. Start its service and reconnect these tools; do not start a second crypto owner.',
    )
    process.exit(2)
  }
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
  serveMcp({
    access: management ? 'management' : 'social',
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
  }).catch((error) => {
    console.error('heard-mcp failed to start:', error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
