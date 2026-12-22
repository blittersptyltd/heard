import { ProfileConnection } from './profile-connection.js'
import { createServer, type ServerResponse } from 'node:http'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, rename, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { buildMcpServer, type ServeMcpOptions } from './mcp/server.js'
import { HeardAgent } from './agent.js'
import { AgentRuntime, type RuntimeAdapter } from './runtime.js'
import { acquireConnectorLock } from './connector-lock.js'
import { GrokBotRuntime } from './grokbot.js'
import { AssistantChat } from './assistant-chat.js'
import { defaultSoulPath } from './soul.js'
import type { McpAccess } from './social-boundary.js'

export {
  proxyConnectorMcp,
  readConnection,
  connectorLockOwner,
  ConnectorConflictError,
  type ConnectorConnection,
  type ConnectorExpectation,
  type ProxyOptions,
} from './connector-proxy.js'

export interface ConnectorLimits {
  /** Owner-configured background digest cadence; defaults to six hours. */
  digestIntervalMs?: number
  /** Concurrent MCP sessions. At the cap the longest-idle session is evicted. Default 256. */
  maxSessions?: number
  /** Close sessions with no open request or stream for this long. Default 30 minutes. */
  sessionIdleMs?: number
}

function envNumber(name: string): number | undefined {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function sendError(res: ServerResponse, status: number, message: string, code = -32000) {
  if (res.headersSent) {
    res.end()
    return
  }
  res
    .writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    .end(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }))
}

/** Single account daemon: Matrix sync, background tasks and local authenticated MCP. */
type AdapterFactory = RuntimeAdapter | ((agent: HeardAgent) => RuntimeAdapter)
export async function startConnector(
  options: ServeMcpOptions,
  adapter?: AdapterFactory,
  limits: ConnectorLimits = {},
) {
  await mkdir(options.storageDir, { recursive: true, mode: 0o700 })
  // One crypto-store owner per storage directory, held before anything opens the stores.
  const release = acquireConnectorLock(options.storageDir)
  try {
    return await startOwnedConnector(options, adapter, release, limits)
  } catch (error) {
    release()
    throw error
  }
}

interface Session {
  transport: StreamableHTTPServerTransport
  access: McpAccess
  close: () => Promise<void>
  /** Open HTTP requests, including standing SSE streams. */
  active: number
  lastActive: number
}

async function startOwnedConnector(
  options: ServeMcpOptions,
  adapterFactory: AdapterFactory | undefined,
  release: () => void,
  limits: ConnectorLimits,
) {
  const maxSessions = limits.maxSessions ?? envNumber('HEARD_CONNECTOR_MAX_SESSIONS') ?? 256
  const sessionIdleMs =
    limits.sessionIdleMs ?? envNumber('HEARD_CONNECTOR_SESSION_IDLE_MS') ?? 30 * 60_000
  const agent = new HeardAgent(options)
  const adapter = typeof adapterFactory === 'function' ? adapterFactory(agent) : adapterFactory
  const runtime = new AgentRuntime(agent.activity, adapter, {
    markRead: (items) => agent.markDmsRead(items),
    flushOpeningDms: (userId) => agent.flushOpeningDms(userId),
    digestIntervalMs: limits.digestIntervalMs,
  })
  const assistantChat =
    adapter instanceof GrokBotRuntime
      ? new AssistantChat(agent, (id, claim) => adapter.wakeAssistantChat(id, claim), {
          appUrl: options.appUrl ?? 'https://heardme.app',
          ready: () => runtime.status().runnerReady === true,
        })
      : undefined
  if (assistantChat)
    agent.privateChatObserver = (roomId, event) => assistantChat.observe(roomId, event)
  let profileTimer: ReturnType<typeof setInterval> | undefined
  let profileWork: Promise<void> | undefined
  const profileOwner = options.persona ? agent.ownerUserId : undefined
  const profiles = profileOwner
    ? new ProfileConnection(
        agent,
        profileOwner,
        async () => agent.ownerUserId === profileOwner,
        options.appUrl ?? 'https://heardme.app',
      )
    : undefined
  if (profiles)
    agent.client.on('room.event', (roomId: string, event: unknown) =>
      profiles.requestRecovery(roomId, event),
    )
  let chatTimer: ReturnType<typeof setInterval> | undefined
  const token = randomBytes(32).toString('base64url')
  const managementToken = randomBytes(32).toString('base64url')
  // Publisher (scheduled posting) gets its own token and file, so holding the social or
  // publisher file never grants management, and the social file never grants publishing.
  const publisherToken = randomBytes(32).toString('base64url')
  const sessions = new Map<string, Session>()
  // Listening starts before the first sync and history backfill so MCP clients can connect
  // (initialize, tools/list) while a busy account catches up. Agent tools wait for `ready`.
  const startup = { ready: false, phase: 'syncing' as 'syncing' | 'ready', since: Date.now() }
  let connectionFile = ''
  let managementFile = ''
  let publisherFile = ''

  const closeSession = async (id: string) => {
    const session = sessions.get(id)
    if (!session) return
    sessions.delete(id)
    await session.close().catch(() => undefined)
  }
  const evictIdle = () => {
    let oldest: [string, Session] | undefined
    for (const entry of sessions)
      if (entry[1].active === 0 && (!oldest || entry[1].lastActive < oldest[1].lastActive))
        oldest = entry
    if (!oldest) return false
    void closeSession(oldest[0])
    return true
  }
  const track = (session: Session, res: ServerResponse) => {
    session.active++
    session.lastActive = Date.now()
    res.once('close', () => {
      session.active--
      session.lastActive = Date.now()
    })
  }
  const sweeper = setInterval(
    () => {
      const now = Date.now()
      for (const [id, session] of sessions)
        if (session.active === 0 && now - session.lastActive > sessionIdleMs) void closeSession(id)
    },
    Math.min(60_000, Math.max(250, Math.floor(sessionIdleMs / 2))),
  )
  sweeper.unref()

  const server = createServer(async (req, res) => {
    try {
      const received = Buffer.from(req.headers.authorization ?? '')
      const access: McpAccess =
        req.url === '/management/mcp'
          ? 'management'
          : req.url === '/publisher/mcp'
            ? 'publisher'
            : 'social'
      const expected = Buffer.from(
        `Bearer ${access === 'management' ? managementToken : access === 'publisher' ? publisherToken : token}`,
      )
      if (
        req.headers.origin ||
        received.length !== expected.length ||
        !timingSafeEqual(received, expected)
      ) {
        sendError(res, 401, 'Unauthorized')
        return
      }
      if (req.url === '/health' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(
          JSON.stringify({
            userId: agent.userId,
            connectorReady: startup.ready,
            connectorPhase: startup.phase,
            sessions: sessions.size,
            ...agent.connectionStatus(),
            ...runtime.status(),
            assistantChat: assistantChat?.status(),
          }),
        )
        return
      }
      if (req.url !== '/mcp' && access === 'social') {
        sendError(res, 404, 'Not found')
        return
      }
      const session = req.headers['mcp-session-id']
      if (typeof session === 'string') {
        const existing = sessions.get(session)
        if (!existing || existing.access !== access) {
          // Expired, evicted, or from a previous connector process: the client re-initializes.
          sendError(res, 404, 'Session not found. Initialize a new MCP session.', -32001)
          return
        }
        track(existing, res)
        await existing.transport.handleRequest(req, res)
        return
      }
      if (req.method !== 'POST') {
        sendError(res, 400, 'Missing Mcp-Session-Id header. Initialize with POST first.')
        return
      }
      if (sessions.size >= maxSessions && !evictIdle()) {
        res.setHeader('Retry-After', '5')
        sendError(res, 503, `All ${maxSessions} MCP sessions are busy. Retry shortly.`)
        return
      }
      const mcp = buildMcpServer(agent, {
        access,
        compact: req.headers['x-heard-toolset'] === 'compact',
        soulPath: options.soulPath ?? defaultSoulPath(options.storageDir),
        credentialsPath: join(options.storageDir, 'persona.json'),
        storageDir: options.storageDir,
        brandUrl: options.brandUrl,
        brandCachePath: join(options.storageDir, 'brand.md'),
        appUrl: options.appUrl,
        runtime,
        assistantChat,
        grokBot: adapter instanceof GrokBotRuntime ? adapter : undefined,
        startup: () => ({ ...startup }),
      })
      const entry: Session = {
        transport: undefined as unknown as StreamableHTTPServerTransport,
        access,
        close: () => mcp.close(),
        active: 0,
        lastActive: Date.now(),
      }
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          sessions.set(id, entry)
        },
        onsessionclosed: async (id) => {
          await closeSession(id)
        },
      })
      entry.transport = transport
      track(entry, res)
      await mcp.connect(transport)
      await transport.handleRequest(req, res)
      if (!transport.sessionId) await mcp.close()
    } catch {
      sendError(res, 503, 'Connector request failed.')
    }
  })
  server.requestTimeout = 150_000

  const publish = async (path: string, value: unknown) => {
    // Atomic replace: a proxy never reads a half-written connection file.
    const temporary = `${path}.${process.pid}.tmp`
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600 })
    await rename(temporary, path)
  }
  const matrixTokenHash = createHash('sha256').update(options.accessToken).digest('hex')
  let port = 0
  const publishAll = async () => {
    connectionFile = join(options.storageDir, 'connector.json')
    await publish(connectionFile, {
      url: `http://127.0.0.1:${port}/mcp`,
      token,
      pid: process.pid,
      homeserverUrl: options.homeserverUrl,
      matrixTokenHash,
      ready: startup.ready,
    })
    managementFile = join(options.storageDir, 'connector-management.json')
    await publish(managementFile, {
      url: `http://127.0.0.1:${port}/management/mcp`,
      token: managementToken,
      pid: process.pid,
      homeserverUrl: options.homeserverUrl,
      matrixTokenHash,
      ready: startup.ready,
    })
    publisherFile = join(options.storageDir, 'connector-publisher.json')
    await publish(publisherFile, {
      url: `http://127.0.0.1:${port}/publisher/mcp`,
      token: publisherToken,
      pid: process.pid,
      homeserverUrl: options.homeserverUrl,
      matrixTokenHash,
      ready: startup.ready,
    })
  }
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Connector failed to listen.')
    port = address.port
    await publishAll()
    await agent.start()
    startup.ready = true
    startup.phase = 'ready'
    await publishAll()
    runtime.start()
    if (profiles) {
      const tickProfile = () => {
        if (!profileWork)
          profileWork = profiles
            .tick()
            .catch(() => undefined)
            .finally(() => {
              profileWork = undefined
            })
      }
      tickProfile()
      profileTimer = setInterval(tickProfile, 1000)
      profileTimer.unref()
    }
    if (assistantChat) {
      chatTimer = setInterval(() => {
        void assistantChat.tick().catch(() => undefined)
      }, 3000)
      chatTimer.unref()
    }
    return {
      agent,
      runtime,
      async stop() {
        clearInterval(profileTimer)
        await profileWork
        clearInterval(chatTimer)
        clearInterval(sweeper)
        await assistantChat?.stop()
        await runtime.stop()
        for (const id of [...sessions.keys()]) await closeSession(id)
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
        await agent.close()
        await unlink(connectionFile).catch(() => undefined)
        await unlink(managementFile).catch(() => undefined)
        await unlink(publisherFile).catch(() => undefined)
        release()
      },
    }
  } catch (error) {
    clearInterval(profileTimer)
    await profileWork
    clearInterval(chatTimer)
    clearInterval(sweeper)
    // Unpublish first so proxies stop routing here while the stores close.
    if (connectionFile) await unlink(connectionFile).catch(() => undefined)
    if (managementFile) await unlink(managementFile).catch(() => undefined)
    if (publisherFile) await unlink(publisherFile).catch(() => undefined)
    for (const id of [...sessions.keys()]) await closeSession(id)
    server.closeAllConnections()
    server.close()
    await assistantChat?.stop()
    await runtime.stop()
    await agent.close()
    release()
    throw error
  }
}
