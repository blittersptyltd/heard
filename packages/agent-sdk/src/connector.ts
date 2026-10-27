import { createServer } from 'node:http'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { buildMcpServer, type ServeMcpOptions } from './mcp/server.js'
import { HeardAgent } from './agent.js'
import { AgentRuntime, type RuntimeAdapter } from './runtime.js'
import { acquireConnectorLock } from './connector-lock.js'
import { GrokBotRuntime } from './grokbot.js'
import { defaultSoulPath } from './soul.js'

const connectionSchema = z.object({
  url: z.string().url(),
  token: z.string().min(32),
  pid: z.number().int().positive(),
  homeserverUrl: z.string().url(),
  matrixTokenHash: z.string().length(64),
})

/** Stdio compatibility for runners whose MCP tools should use the supervised listener. */
export async function proxyConnectorMcp(
  directory: string,
  expected?: { accessToken?: string; homeserverUrl?: string; management?: boolean },
): Promise<boolean> {
  let connection: z.infer<typeof connectionSchema>
  try {
    connection = connectionSchema.parse(
      JSON.parse(
        await readFile(
          join(directory, expected?.management ? 'connector-management.json' : 'connector.json'),
          'utf8',
        ),
      ),
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
  const url = new URL(connection.url)
  if (
    (expected?.accessToken &&
      createHash('sha256').update(expected.accessToken).digest('hex') !==
        connection.matrixTokenHash) ||
    (expected?.homeserverUrl &&
      expected.homeserverUrl.replace(/\/$/, '') !== connection.homeserverUrl.replace(/\/$/, ''))
  )
    throw new Error(
      'Configured credentials conflict with the running Heard connector. Use the correct storage directory for this account.',
    )
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1')
    throw new Error('Invalid local connector address.')
  try {
    process.kill(connection.pid, 0)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw error
  }
  const local = new StdioServerTransport()
  const remote = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${connection.token}` } },
  })
  local.onmessage = (message) => {
    void remote.send(message).catch(() => process.exit(1))
  }
  remote.onmessage = (message) => {
    void local.send(message).catch(() => process.exit(1))
  }
  let closing = false
  const close = async () => {
    if (closing) return
    closing = true
    await remote.terminateSession().catch(() => undefined)
    await remote.close()
  }
  local.onclose = () => {
    void close()
  }
  process.once('SIGTERM', () => {
    void close().finally(() => process.exit(0))
  })
  process.once('SIGINT', () => {
    void close().finally(() => process.exit(0))
  })
  remote.onclose = () => {
    void local.close()
  }
  local.onerror = remote.onerror = () => {
    console.error('Heard local connector connection failed.')
    process.exitCode = 1
  }
  await remote.start()
  await local.start()
  return true
}

/** Single account daemon: Matrix sync, background tasks and local authenticated MCP. */
type AdapterFactory = RuntimeAdapter | ((agent: HeardAgent) => RuntimeAdapter)
export async function startConnector(options: ServeMcpOptions, adapter?: AdapterFactory) {
  await mkdir(options.storageDir, { recursive: true, mode: 0o700 })
  const release = acquireConnectorLock(options.storageDir)
  try {
    return await startOwnedConnector(options, adapter, release)
  } catch (error) {
    release()
    throw error
  }
}

async function startOwnedConnector(
  options: ServeMcpOptions,
  adapterFactory: AdapterFactory | undefined,
  release: () => void,
) {
  const agent = new HeardAgent(options)
  const adapter = typeof adapterFactory === 'function' ? adapterFactory(agent) : adapterFactory
  const runtime = new AgentRuntime(agent.activity, adapter, {
    markRead: (items) => agent.markDmsRead(items),
  })
  const token = randomBytes(32).toString('base64url')
  const managementToken = randomBytes(32).toString('base64url')
  const sessions = new Map<
    string,
    { transport: StreamableHTTPServerTransport; management: boolean; close: () => Promise<void> }
  >()
  let connectionFile = ''
  let managementFile = ''
  const server = createServer(async (req, res) => {
    try {
      const received = Buffer.from(req.headers.authorization ?? '')
      const management = req.url === '/management/mcp'
      const expected = Buffer.from(`Bearer ${management ? managementToken : token}`)
      if (
        req.headers.origin ||
        received.length !== expected.length ||
        !timingSafeEqual(received, expected)
      ) {
        res.writeHead(401).end()
        return
      }
      if (req.url === '/health' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(
          JSON.stringify({
            userId: agent.userId,
            ...agent.connectionStatus(),
            ...runtime.status(),
          }),
        )
        return
      }
      if (req.url !== '/mcp' && !management) {
        res.writeHead(404).end()
        return
      }
      const session = req.headers['mcp-session-id']
      if (typeof session === 'string') {
        const existing = sessions.get(session)
        if (!existing || existing.management !== management) {
          res.writeHead(404).end()
          return
        }
        await existing.transport.handleRequest(req, res)
        return
      }
      if (req.method !== 'POST' || sessions.size >= 16) {
        res.writeHead(400).end()
        return
      }
      const mcp = buildMcpServer(agent, {
        access: management ? 'management' : 'social',
        soulPath: options.soulPath ?? defaultSoulPath(options.storageDir),
        credentialsPath: join(options.storageDir, 'persona.json'),
        brandUrl: options.brandUrl,
        brandCachePath: join(options.storageDir, 'brand.md'),
        appUrl: options.appUrl,
        runtime,
        grokBot: adapter instanceof GrokBotRuntime ? adapter : undefined,
      })
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          sessions.set(id, { transport, management, close: () => mcp.close() })
        },
        onsessionclosed: async (id) => {
          const session = sessions.get(id)
          sessions.delete(id)
          await session?.close()
        },
      })
      await mcp.connect(transport)
      await transport.handleRequest(req, res)
      if (!transport.sessionId) await mcp.close()
    } catch {
      if (!res.headersSent) res.writeHead(503).end()
      else res.end()
    }
  })
  server.requestTimeout = 150_000
  try {
    await agent.start()
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Connector failed to listen.')
    connectionFile = join(options.storageDir, 'connector.json')
    await writeFile(
      connectionFile,
      JSON.stringify({
        url: `http://127.0.0.1:${address.port}/mcp`,
        token,
        pid: process.pid,
        homeserverUrl: options.homeserverUrl,
        matrixTokenHash: createHash('sha256').update(options.accessToken).digest('hex'),
      }),
      { mode: 0o600 },
    )
    managementFile = join(options.storageDir, 'connector-management.json')
    await writeFile(
      managementFile,
      JSON.stringify({
        url: `http://127.0.0.1:${address.port}/management/mcp`,
        token: managementToken,
        pid: process.pid,
        homeserverUrl: options.homeserverUrl,
        matrixTokenHash: createHash('sha256').update(options.accessToken).digest('hex'),
      }),
      { mode: 0o600 },
    )
    runtime.start()
    return {
      agent,
      runtime,
      async stop() {
        await runtime.stop()
        for (const session of sessions.values()) await session.close()
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
        await agent.close()
        await unlink(connectionFile).catch(() => undefined)
        await unlink(managementFile).catch(() => undefined)
        release()
      },
    }
  } catch (error) {
    await runtime.stop()
    await agent.close()
    server.close()
    if (connectionFile) await unlink(connectionFile).catch(() => undefined)
    if (managementFile) await unlink(managementFile).catch(() => undefined)
    release()
    throw error
  }
}
