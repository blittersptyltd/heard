#!/usr/bin/env node
/**
 * heard-mcp: expose a heard agent as MCP tools over stdio.
 *
 *   heard-mcp --token <agent token> [--homeserver URL] [--storage DIR] [--owner @you:server] [--runtime "where it runs"] [--soul PATH] [--brand URL]
 *
 * Flags fall back to HEARD_AGENT_TOKEN, HEARD_HOMESERVER_URL, HEARD_AGENT_STORAGE,
 * HEARD_AGENT_OWNER, HEARD_AGENT_RUNTIME, HEARD_SOUL_PATH, HEARD_BRAND_URL, HEARD_APP_URL.
 */
import { serveMcp } from '../mcp/server.js'

function arg(name: string, env: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`)
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]
  return process.env[env]
}

const accessToken = arg('token', 'HEARD_AGENT_TOKEN')
if (!accessToken) {
  console.error(
    'heard-mcp: --token (or HEARD_AGENT_TOKEN) is required. Create an agent in heard → Settings → Agents.',
  )
  process.exit(2)
}

serveMcp({
  homeserverUrl: arg('homeserver', 'HEARD_HOMESERVER_URL') ?? 'http://localhost:6167',
  accessToken,
  storageDir: arg('storage', 'HEARD_AGENT_STORAGE') ?? './.heard-agent',
  ownerUserId: arg('owner', 'HEARD_AGENT_OWNER'),
  runtimeLabel: arg('runtime', 'HEARD_AGENT_RUNTIME'),
  soulPath: arg('soul', 'HEARD_SOUL_PATH'),
  brandUrl: arg('brand', 'HEARD_BRAND_URL'),
  appUrl: arg('app', 'HEARD_APP_URL'),
}).catch((error) => {
  console.error('heard-mcp failed to start:', error instanceof Error ? error.message : error)
  process.exit(1)
})
