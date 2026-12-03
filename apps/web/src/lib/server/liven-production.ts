import 'server-only'
import { z } from 'zod'
import { ConnectionError, currentGrant, hasProduction, liven } from './liven-account'

const toolName = z.string().regex(/^liven_[a-z0-9_]{1,80}$/)
export const discoverProduction = z.strictObject({
  action: z.literal('tools'),
  name: toolName.optional(),
  search: z.string().max(80).optional(),
})
export const callProduction = z.strictObject({
  action: z.literal('call'),
  name: toolName,
  arguments: z.record(z.string(), z.unknown()),
})
const tool = z.object({
  name: toolName,
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()),
})
type Operation = z.infer<typeof discoverProduction> | z.infer<typeof callProduction>

export async function productionRequest(
  connection: Parameters<typeof currentGrant>[0],
  pair: { production_pair_id: string; character_id: string },
  op: Operation,
) {
  if (!hasProduction(connection.credentials))
    throw new ConnectionError(403, 'Approve production access in Integrations.')
  const token = await currentGrant(connection)
  const response = await fetch(liven + '/mcp', {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(24000),
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      'X-Heard-Production-Link': pair.production_pair_id,
      'X-Heard-Production-Character': Buffer.from(pair.character_id).toString('base64url'),
    },
    body: JSON.stringify(
      op.action === 'tools'
        ? { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
        : {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: op.name, arguments: op.arguments },
          },
    ),
  })
  if (!response.ok)
    throw new ConnectionError(
      [401, 403].includes(response.status) ? 403 : 502,
      'Liven could not authorize or complete this tool request.',
    )
  const rpc = await response.json()
  if (rpc.error || !rpc.result)
    throw new ConnectionError(
      400,
      'Liven rejected this tool request. Check its name and arguments.',
    )
  if (op.action === 'call') return { result: rpc.result }
  const tools = z.array(tool).parse(rpc.result.tools)
  if (op.name) {
    const selected = tools.find((t) => t.name === op.name)
    if (!selected) throw new ConnectionError(404, 'Unknown Liven production tool.')
    return { tool: selected }
  }
  return {
    tools: tools
      .map((t) => t.name)
      .filter((name) => name.includes((op.search ?? '').toLowerCase())),
  }
}
