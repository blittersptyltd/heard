import { afterEach, expect, it, vi } from 'vitest'
import { encryptSecret } from './secrets'
import { productionRequest } from './liven-production'

vi.mock('./env', () => ({ serverEnv: () => ({ APP_ENCRYPTION_KEY: '00'.repeat(32) }) }))
const pair = { production_pair_id: '1bd6d5c1-6e98-46df-bf4f-6b04d93dce09', character_id: 'summer' }
function account(scope: string) {
  return {
    id: 'account',
    refresh_lease: '-infinity',
    expires_at: new Date(Date.now() + 300000).toISOString(),
    credentials: encryptSecret(
      JSON.stringify({
        access_token: 'lva_' + 'a'.repeat(43),
        refresh_token: 'lvr_' + 'b'.repeat(43),
        scope,
        expires_in: 300,
        token_type: 'Bearer',
      }),
    ),
  }
}
afterEach(() => vi.unstubAllGlobals())
it('requires an upgraded account before contacting Liven', async () => {
  const network = vi.fn()
  vi.stubGlobal('fetch', network)
  await expect(
    productionRequest(account('draft:read'), pair, { action: 'tools' }),
  ).rejects.toMatchObject({ status: 403 })
  expect(network).not.toHaveBeenCalled()
})
it('dispatches through the linked character with compact discovery and one native tool call', async () => {
  const connection = account('assets:read assets:write draft:write draft:read')
  const tools = [
    { name: 'liven_read_shoot', description: 'Read shoot', inputSchema: { type: 'object' } },
  ]
  const network = vi.fn(async (input: string, init: RequestInit) => {
    expect(input).toBe('https://livenme.app/mcp')
    const headers = new Headers(init.headers)
    expect(headers.get('x-heard-production-character')).toBe(
      Buffer.from('summer').toString('base64url'),
    )
    expect(headers.get('x-heard-production-link')).toBe(pair.production_pair_id)
    expect(headers.get('authorization')).toBe('Bearer lva_' + 'a'.repeat(43))
    const body = JSON.parse(String(init.body))
    if (body.method === 'tools/list') return Response.json({ result: { tools } })
    expect(body).toMatchObject({
      method: 'tools/call',
      params: { name: 'liven_read_shoot', arguments: { shootId: 'shoot' } },
    })
    return Response.json({ result: { content: [{ type: 'text', text: 'shoot' }] } })
  })
  vi.stubGlobal('fetch', network)
  expect(await productionRequest(connection, pair, { action: 'tools', search: 'shoot' })).toEqual({
    tools: ['liven_read_shoot'],
  })
  expect(
    await productionRequest(connection, pair, { action: 'tools', name: 'liven_read_shoot' }),
  ).toEqual({ tool: tools[0] })
  expect(
    await productionRequest(connection, pair, {
      action: 'call',
      name: 'liven_read_shoot',
      arguments: { shootId: 'shoot' },
    }),
  ).toMatchObject({ result: { content: [{ text: 'shoot' }] } })
  expect(network).toHaveBeenCalledTimes(3)
})
