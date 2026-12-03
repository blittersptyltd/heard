import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { readHermesConnection } from './hermes-pairing.js'

/** Tool transport for a paired private connector. Account credentials stay at the integration. */
export async function serveIntegrationTools(path: string) {
  const connection = await readHermesConnection(path)
  if (
    !/^hm_[a-f0-9]{20}$/.test(connection.username) ||
    new URL(connection.appUrl).origin !== 'https://heardme.app'
  )
    throw new Error('This integration requires a paired Heard Direct Chat.')
  const account = z.object({
    userId: z.literal('@ai.' + connection.username + ':heardme.app'),
    accessToken: z.string().min(1),
  })
  const server = new McpServer({ name: 'heard-integrations', version: '1.0.0' })
  const inputs = { integration: z.literal('liven') }
  const name = z.string().regex(/^liven_[a-z0-9_]{1,80}$/)
  async function dispatch(action: string, input: Record<string, unknown>) {
    const { integration, ...params } = input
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
      throw new Error(
        data.error || 'Link the character and enable production in Heard agent settings.',
      )
    if (action === 'call') return data.result
    return { content: [{ type: 'text' as const, text: JSON.stringify(data.tool ?? data.tools) }] }
  }
  server.registerTool(
    'integration_tools',
    {
      description:
        'Find tools for the linked character. Search by keyword, or give an exact tool name for its arguments.',
      inputSchema: { ...inputs, search: z.string().max(80).optional(), name: name.optional() },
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
