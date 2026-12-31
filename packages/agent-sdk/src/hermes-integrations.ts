import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { hermesModelProfile } from './hermes-model-profile.js'
import { registerDirectHerdTools } from './herd-management.js'
import { readHermesConnection } from './hermes-pairing.js'

/** Connectors configured through the environment have storage but no connection file. */
async function savedUsername(storage: string) {
  const saved = z
    .object({ userId: z.string() })
    .parse(JSON.parse(await readFile(join(storage, 'persona.json'), 'utf8')))
  return saved.userId.match(/^@ai\.([^:]+):heardme\.app$/)?.[1] ?? ''
}

/** Tool transport for a paired private connector. Account credentials stay at the integration. */
export async function serveIntegrationTools(
  from: string | { storage: string; home: string },
  herdsOnly = false,
) {
  const connection =
    typeof from === 'string'
      ? await readHermesConnection(from)
      : {
          ...from,
          username: await savedUsername(from.storage),
          appUrl: 'https://heardme.app',
          modelMode: undefined,
        }
  if (
    !/^hm_[a-f0-9]{20}$/.test(connection.username) ||
    (!herdsOnly && new URL(connection.appUrl).origin !== 'https://heardme.app') ||
    new URL(connection.appUrl).protocol !== 'https:'
  )
    throw new Error('This integration requires a paired Heard Direct Chat.')
  const compact =
    (await hermesModelProfile(connection.home, connection.modelMode)) === 'local-small'
  const account = z.object({
    userId: z.literal('@ai.' + connection.username + ':' + new URL(connection.appUrl).host),
    accessToken: z.string().min(1),
  })
  const server = new McpServer({ name: 'heard-integrations', version: '1.0.0' })
  if (herdsOnly) {
    registerDirectHerdTools(server, async () => {
      const { accessToken } = account.parse(
        JSON.parse(await readFile(join(connection.storage, 'persona.json'), 'utf8')),
      )
      return { appUrl: new URL(connection.appUrl).origin, agentToken: accessToken }
    })
    await server.connect(new StdioServerTransport())
    return
  }
  const inputs = { integration: z.literal('liven') }
  const name = z.string().regex(/^liven_[a-z0-9_]{1,80}$/)
  async function dispatch(action: string, input: Record<string, unknown>) {
    const { integration, offset, ...params } = input
    const { accessToken } = account.parse(
      JSON.parse(await readFile(join(connection.storage, 'persona.json'), 'utf8')),
    )
    const res = await fetch('https://heardme.app/api/integrations/' + integration + '/agent', {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...params }),
      signal: AbortSignal.timeout(65000),
    })
    const data = await res.json()
    if (!res.ok || !data.linked)
      throw new Error(data.error || 'Link a Liven character in Heard agent settings.')
    if (action === 'call') return data.result
    let result = data.tool ?? data.tools
    if (compact && !data.tool && Array.isArray(data.tools)) {
      const start = typeof offset === 'number' ? offset : 0
      const next = start + 8
      result = {
        tools: data.tools.slice(start, next),
        ...(next < data.tools.length ? { nextOffset: next } : {}),
      }
    }
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
  }
  server.registerTool(
    'integration_tools',
    {
      description:
        'Find tools for the linked character. Search by keyword, or give an exact tool name for its arguments.',
      inputSchema: {
        ...inputs,
        search: z.string().max(80).optional(),
        name: name.optional(),
        ...(compact
          ? {
              offset: z
                .number()
                .int()
                .nonnegative()
                .optional()
                .describe('Use nextOffset for more matching tools.'),
            }
          : {}),
      },
    },
    (args) => dispatch('tools', args),
  )
  server.registerTool(
    'integration_call',
    {
      description:
        'Run a discovered tool through the owner-approved Heard integration. Reuse the operation ID to check a pending change.',
      inputSchema: { ...inputs, name, arguments: z.record(z.string(), z.unknown()) },
    },
    (args) => dispatch('call', args),
  )
  await server.connect(new StdioServerTransport())
}
