import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { expect, it, vi } from 'vitest'
import { serveIntegrationTools } from '../src/hermes-integrations.js'

it.each(['ollama', 'anthropic'])(
  'serves the appropriate tool catalogue for %s',
  async (provider) => {
    const dir = await mkdtemp(join(tmpdir(), 'heard-model-'))
    const path = join(dir, 'connection.json')
    const username = 'hm_' + '0'.repeat(20)
    const client = new Client({ name: 'test', version: '1' })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    const connect = McpServer.prototype.connect
    const spy = vi.spyOn(McpServer.prototype, 'connect').mockImplementation(function (
      this: McpServer,
    ) {
      return connect.call(this, remote)
    })
    const tools = Array.from({ length: 10 }, (_, i) => 'liven_tool_' + i)
    const fetch = vi.fn(async (_url: unknown, request: RequestInit) => {
      const body = JSON.parse(String(request.body))
      expect(body.offset).toBeUndefined()
      return Response.json({
        linked: true,
        ...(body.name ? { tool: { name: body.name, inputSchema: { type: 'object' } } } : { tools }),
      })
    })
    vi.stubGlobal('fetch', fetch)
    try {
      await writeFile(
        path,
        JSON.stringify({
          version: 1,
          profile: 'demo',
          home: dir,
          source: dir,
          python: 'python',
          storage: dir,
          owner: '@owner:test',
          name: 'Test',
          computer: 'test',
          username,
          appUrl: 'https://heardme.app',
        }),
      )
      await writeFile(join(dir, 'config.yaml'), 'model: {provider: ' + provider + '}')
      await writeFile(
        join(dir, 'persona.json'),
        JSON.stringify({ userId: '@ai.' + username + ':heardme.app', accessToken: 'fixture' }),
      )
      await serveIntegrationTools(path)
      await client.connect(local)
      const list = async (args: Record<string, unknown>) => {
        const result = await client.callTool({
          name: 'integration_tools',
          arguments: { integration: 'liven', ...args },
        })
        expect(result.isError).toBeFalsy()
        return JSON.parse((result.content as { text: string }[])[0]!.text)
      }
      if (provider === 'ollama') {
        expect(await list({})).toEqual({ tools: tools.slice(0, 8), nextOffset: 8 })
        expect(await list({ offset: 8 })).toEqual({ tools: tools.slice(8) })
      } else expect(await list({})).toEqual(tools)
      expect(await list({ name: tools[9] })).toEqual({
        name: tools[9],
        inputSchema: { type: 'object' },
      })
    } finally {
      await client.close()
      await remote.close()
      vi.unstubAllGlobals()
      spy.mockRestore()
      await rm(dir, { recursive: true, force: true })
    }
  },
)
