import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  LATEST_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
  type JSONRPCMessage,
  type JSONRPCRequest,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js'

export const connectionSchema = z.object({
  url: z.string().url(),
  token: z.string().min(32),
  pid: z.number().int().positive(),
  homeserverUrl: z.string().url(),
  matrixTokenHash: z.string().length(64),
  /** Absent on connectors before 0.3.11, which only publish this file once ready. */
  ready: z.boolean().optional(),
})
export type ConnectorConnection = z.infer<typeof connectionSchema>

export interface ConnectorExpectation {
  compact?: boolean
  accessToken?: string
  homeserverUrl?: string
  management?: boolean
  /** Scheduled-posting access (heard-mcp --publisher). Exclusive with management. */
  publisher?: boolean
}

type ProxyAccess = 'social' | 'management' | 'publisher'
function accessOf(expected?: ConnectorExpectation): ProxyAccess {
  if (expected?.management && expected?.publisher)
    throw new Error('Choose --management or --publisher, not both.')
  return expected?.management ? 'management' : expected?.publisher ? 'publisher' : 'social'
}

export interface ProxyOptions {
  /**
   * Keep serving stdio while no connector is published yet (service starting, restarting or
   * not installed) instead of returning false. Requests are answered locally until it appears.
   */
  wait?: boolean
  /** How long initialize may wait for a live connector before answering locally. */
  initializeWaitMs?: number
  /** How long a tool call may wait for a reconnect before returning a "starting" error. */
  callWaitMs?: number
  /** Upper bound on the reconnect backoff. */
  maxBackoffMs?: number
}

export class ConnectorConflictError extends Error {}

class RetryableError extends Error {}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function connectionFile(directory: string, access?: boolean | ProxyAccess) {
  const kind = access === true ? 'management' : access === false || !access ? 'social' : access
  return join(
    directory,
    kind === 'management'
      ? 'connector-management.json'
      : kind === 'publisher'
        ? 'connector-publisher.json'
        : 'connector.json',
  )
}

/** The published connector for this storage, or undefined when none is running. */
export async function readConnection(
  directory: string,
  access?: boolean | ProxyAccess,
): Promise<ConnectorConnection | undefined> {
  let raw: string
  try {
    raw = await readFile(connectionFile(directory, access), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  const connection = connectionSchema.parse(JSON.parse(raw))
  const url = new URL(connection.url)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password)
    throw new Error('Invalid local connector address.')
  return alive(connection.pid) ? connection : undefined
}

export function assertConnectionMatches(
  connection: ConnectorConnection,
  expected?: ConnectorExpectation,
) {
  if (
    (expected?.accessToken &&
      createHash('sha256').update(expected.accessToken).digest('hex') !==
        connection.matrixTokenHash) ||
    (expected?.homeserverUrl &&
      expected.homeserverUrl.replace(/\/$/, '') !== connection.homeserverUrl.replace(/\/$/, ''))
  )
    throw new ConnectorConflictError(
      'Configured credentials conflict with the running Heard connector. Use the correct storage directory for this account.',
    )
}

/** Pid of another live process holding the storage lock (a connector that is still starting). */
export function connectorLockOwner(directory: string): number | undefined {
  try {
    const { pid } = JSON.parse(readFileSync(join(directory, 'connector.lock'), 'utf8')) as {
      pid?: unknown
    }
    if (typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid)
      return alive(pid) ? pid : undefined
  } catch {
    /* No lock, or unreadable: nothing is starting. */
  }
  return undefined
}

const delay = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref()
  })
/** Like delay, but keeps the process alive so a pending DELETE can finish after stdin ends. */
const hold = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function sdkVersion() {
  try {
    const { version } = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version?: string }
    return version ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

const STATUS_TOOL: Tool = {
  name: 'heard_status',
  description:
    'Heard connector status. If other Heard tools are missing, the local connector is still starting: wait a few seconds and list tools again.',
  inputSchema: { type: 'object', properties: {} },
}

const ACTIVITY_RESOURCE = {
  uri: 'heard://activity',
  name: 'activity',
  description: 'Unread DMs, likes, comments and mentions. Acknowledge only after handling.',
  mimeType: 'application/json',
}

/** The package's real tool list, built without a Matrix connection or storage access. */
async function staticTools(access: ProxyAccess, compact = false): Promise<Tool[]> {
  try {
    const [{ buildMcpServer }, { Client }, { InMemoryTransport }] = await Promise.all([
      import('./mcp/server.js'),
      import('@modelcontextprotocol/sdk/client/index.js'),
      import('@modelcontextprotocol/sdk/inMemory.js'),
    ])
    // Tool registration only subscribes to activity; handlers never run on this stub.
    const stub = {
      activity: { subscribe: () => () => undefined },
      onMention: () => () => undefined,
    } as unknown as Parameters<typeof buildMcpServer>[0]
    const server = buildMcpServer(stub, {
      access,
      compact,
      soulPath: join('/nonexistent', 'SOUL.md'),
    })
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'heard-mcp-static', version: '1' })
    await server.connect(serverSide)
    await client.connect(clientSide)
    const { tools } = await client.listTools()
    await client.close().catch(() => undefined)
    await server.close().catch(() => undefined)
    return tools.length ? tools : [STATUS_TOOL]
  } catch {
    return [STATUS_TOOL]
  }
}

function describe(error: unknown): string {
  if (error instanceof StreamableHTTPError)
    return `HTTP ${error.code}: ${error.message.replace(/^Streamable HTTP error: /, '')}`
  if (error instanceof Error) {
    const cause = (error as { cause?: { code?: string; message?: string } }).cause
    return cause?.code ? `${error.message} (${cause.code})` : error.message
  }
  return String(error)
}

/** Errors meaning the request never reached a live session, so resending it is safe. */
function resendable(error: unknown): boolean {
  if (error instanceof StreamableHTTPError) return error.code === 404 || error.code === 401
  const code = (error as { cause?: { code?: string } }).cause?.code
  return code === 'ECONNREFUSED'
}

type Id = string | number

/**
 * stdio MCP endpoint backed by the supervised connector. Answers the handshake immediately,
 * finds the connector in the background, re-initializes after connector restarts or session
 * expiry, and always releases its connector session when the client goes away.
 */
class ConnectorProxy {
  private readonly local = new StdioServerTransport()
  private readonly access: ProxyAccess
  private remote?: StreamableHTTPClientTransport
  private connection?: ConnectorConnection
  private remoteInit?: Record<string, unknown>
  private generation = 0
  private state: 'waiting' | 'connected' | 'conflict' | 'closing' = 'waiting'
  private loop?: Promise<void>
  private clientInit?: Record<string, unknown>
  private provisional = false
  private everConnected = false
  private lastError = 'connector not published yet'
  private readonly startedAt = Date.now()
  private readonly subscriptions = new Set<string>()
  private readonly inflight = new Map<Id, JSONRPCRequest>()
  private readonly internal = new Map<
    Id,
    { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }
  >()
  private waiters: (() => void)[] = []
  private toolsPromise?: Promise<Tool[]>
  private internalId = 0
  private markAttempted!: () => void
  /** Settles after the first connection attempt, successful or not. */
  private readonly attempted = new Promise<void>((resolve) => (this.markAttempted = resolve))

  constructor(
    private readonly directory: string,
    private readonly expected: ConnectorExpectation | undefined,
    private readonly options: Required<Omit<ProxyOptions, 'wait'>>,
  ) {
    this.access = accessOf(expected)
  }

  async start() {
    const close = (reason: string) => {
      void this.shutdown(reason)
    }
    // StdioServerTransport ignores stdin end: a client that closes the pipe must still free
    // its connector session.
    process.stdin.once('end', () => close('stdin ended'))
    process.stdin.once('close', () => close('stdin closed'))
    process.stdout.on('error', () => close('stdout closed'))
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const)
      process.once(signal, () => close(signal))
    this.local.onmessage = (message) => this.fromClient(message)
    this.local.onerror = () => undefined
    this.local.onclose = () => close('stdio closed')
    // Build the provisional list early so tools/list stays fast while the connector starts.
    this.toolsPromise = staticTools(this.access, this.expected?.compact)
    // The connector handshake starts with the client's initialize, so it negotiates the
    // client's protocol version.
    await this.local.start()
  }

  private toClient(message: JSONRPCMessage) {
    if (this.state === 'closing') return
    this.local.send(message).catch(() => void this.shutdown('stdout failed'))
  }

  private reply(id: Id, result: Record<string, unknown>) {
    this.toClient({ jsonrpc: '2.0', id, result } as JSONRPCMessage)
  }

  private fail(id: Id, message: string, code = -32603) {
    this.toClient({ jsonrpc: '2.0', id, error: { code, message } } as JSONRPCMessage)
  }

  private statusText(): string {
    if (this.state === 'conflict') return this.lastError
    const waited = Math.round((Date.now() - this.startedAt) / 1000)
    const owner = connectorLockOwner(this.directory)
    const where = owner
      ? `Heard process ${owner} owns this storage but has not published its connector yet (still starting, or a standalone heard-mcp that cannot share tools).`
      : 'No Heard connector is running for this storage yet.'
    return `heard_connector_starting: ${where} Last check: ${this.lastError}. Waited ${waited}s. No action was taken. Retry in a few seconds; this MCP connection attaches automatically once the heard-listen / heard-grokbot service is ready.`
  }

  private fromClient(message: JSONRPCMessage) {
    if (this.state === 'closing') return
    const m = message as { id?: Id; method?: string; params?: Record<string, unknown> }
    if (m.method !== undefined && m.id !== undefined) {
      void this.clientRequest(message as JSONRPCRequest)
      return
    }
    // The proxy completes its own handshake with each connector session.
    if (m.method === 'notifications/initialized') return
    if (this.state === 'connected') this.forward(message)
  }

  private async clientRequest(request: JSONRPCRequest) {
    const { id, method } = request
    const params = (request.params ?? {}) as Record<string, unknown>
    if (method === 'initialize') {
      this.clientInit = params
      this.ensureLoop()
      // Use a live connector when one answers quickly; never hold the handshake for long.
      if (this.state !== 'connected')
        await Promise.race([this.attempted, delay(this.options.initializeWaitMs)])
      if (this.state === 'connected' && this.remoteInit) {
        this.reply(id, this.remoteInit)
        return
      }
      const requested = params['protocolVersion']
      this.reply(id, {
        protocolVersion:
          typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
            ? requested
            : LATEST_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: true },
          resources: { subscribe: true, listChanged: true },
        },
        serverInfo: { name: 'heard', version: sdkVersion() },
        instructions: (await import('./social-boundary.js')).SOCIAL_BOUNDARY_INSTRUCTIONS,
      })
      return
    }
    if (method === 'tools/call' && params['name'] === STATUS_TOOL.name) {
      this.reply(id, {
        content: [
          {
            type: 'text',
            text:
              this.state === 'connected'
                ? 'Heard connector connected. Call runtime_status for details.'
                : this.statusText(),
          },
        ],
      })
      return
    }
    if (method === 'resources/subscribe' && typeof params['uri'] === 'string')
      this.subscriptions.add(params['uri'])
    if (method === 'resources/unsubscribe' && typeof params['uri'] === 'string')
      this.subscriptions.delete(params['uri'])
    if (this.state === 'connected') {
      this.forward(request)
      return
    }
    switch (method) {
      case 'ping':
      case 'logging/setLevel':
      case 'resources/subscribe':
      case 'resources/unsubscribe':
        // Subscriptions are replayed to the connector once it is reachable.
        this.reply(id, {})
        return
      case 'tools/list':
        this.provisional = true
        this.reply(id, { tools: await this.toolsPromise! })
        return
      case 'resources/list':
        this.reply(id, { resources: [ACTIVITY_RESOURCE] })
        return
      case 'resources/templates/list':
        this.reply(id, { resourceTemplates: [] })
        return
    }
    // Give a quick reconnect (connector restart, session expiry) a moment before refusing.
    await Promise.race([this.connected(), delay(this.options.callWaitMs)])
    if (this.isConnected()) {
      this.forward(request)
      return
    }
    if (method === 'tools/call')
      this.reply(id, { isError: true, content: [{ type: 'text', text: this.statusText() }] })
    else this.fail(id, this.statusText())
  }

  private forward(message: JSONRPCMessage, retried = false) {
    const remote = this.remote
    if (!remote) return
    const request = message as JSONRPCRequest
    const isRequest = request.method !== undefined && request.id !== undefined
    if (isRequest) this.inflight.set(request.id, request)
    remote.send(message).catch((error: unknown) => {
      if (this.state === 'closing') return
      if (isRequest) this.inflight.delete(request.id)
      const reason = describe(error)
      if (resendable(error) || !(error instanceof StreamableHTTPError)) this.lost(reason)
      if (!isRequest) return
      if (resendable(error) && !retried) {
        void Promise.race([
          this.connected(),
          delay(Math.max(this.options.callWaitMs, 10_000)),
        ]).then(() => {
          if (this.state === 'connected') this.forward(message, true)
          else
            this.fail(request.id, `Heard connector unavailable (${reason}). ${this.statusText()}`)
        })
        return
      }
      this.fail(request.id, `Heard connector request failed (${reason}). Retry the call.`)
    })
  }

  private fromRemote(message: JSONRPCMessage) {
    const m = message as {
      id?: Id
      method?: string
      result?: Record<string, unknown>
      error?: { message?: string }
    }
    if (m.method === undefined && m.id !== undefined) {
      const internal = this.internal.get(m.id)
      if (internal) {
        this.internal.delete(m.id)
        if (m.error) internal.reject(new Error(m.error.message ?? 'Connector error'))
        else internal.resolve(m.result ?? {})
        return
      }
      this.inflight.delete(m.id)
    }
    this.toClient(message)
  }

  private isConnected() {
    return this.state === 'connected'
  }

  private connected(): Promise<void> {
    if (this.state === 'connected') return Promise.resolve()
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  private ensureLoop() {
    if (this.loop || this.state === 'connected' || this.state === 'closing') return
    if (this.state === 'conflict') return
    this.loop = this.connectLoop().finally(() => {
      this.loop = undefined
    })
  }

  private async connectLoop() {
    let backoff = 100
    while (this.state === 'waiting') {
      try {
        await this.connectOnce()
        return
      } catch (error) {
        this.markAttempted()
        if (this.state !== 'waiting') return
        this.lastError = describe(error)
        if (error instanceof ConnectorConflictError) {
          this.state = 'conflict'
          return
        }
      }
      await delay(backoff)
      backoff = Math.min(backoff * 2, this.options.maxBackoffMs)
    }
  }

  private internalRequest(
    remote: StreamableHTTPClientTransport,
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    const id = `heard-mcp-proxy:${++this.internalId}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.internal.delete(id)
        reject(new RetryableError(`connector did not answer ${method} within ${timeoutMs}ms`))
      }, timeoutMs)
      timer.unref()
      this.internal.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      remote.send({ jsonrpc: '2.0', id, method, params } as JSONRPCMessage).catch((error) => {
        clearTimeout(timer)
        this.internal.delete(id)
        reject(error as Error)
      })
    })
  }

  private async connectOnce() {
    const connection = await readConnection(this.directory, this.access)
    if (!connection) throw new RetryableError('connector not published yet')
    assertConnectionMatches(connection, this.expected)
    const generation = ++this.generation
    const remote = new StreamableHTTPClientTransport(new URL(connection.url), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${connection.token}`,
          ...(this.expected?.compact ? { 'X-Heard-Toolset': 'compact' } : {}),
        },
      },
    })
    remote.onmessage = (message) => {
      if (generation === this.generation) this.fromRemote(message)
    }
    remote.onerror = () => undefined
    remote.onclose = () => {
      if (generation === this.generation) this.lost('connector stream closed')
    }
    try {
      await remote.start()
      const result = await this.internalRequest(
        remote,
        'initialize',
        this.clientInit ?? {
          protocolVersion: LATEST_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'heard-mcp', version: sdkVersion() },
        },
        10_000,
      )
      if (typeof result['protocolVersion'] === 'string')
        remote.setProtocolVersion(result['protocolVersion'])
      await remote.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      if (generation !== this.generation || this.state !== 'waiting') throw new Error('superseded')
      this.remote = remote
      this.connection = connection
      this.remoteInit = result
      this.state = 'connected'
    } catch (error) {
      if (generation === this.generation) this.generation++
      // Never leave a half-made session behind on the connector.
      if (remote.sessionId)
        await Promise.race([remote.terminateSession().catch(() => undefined), delay(2000)])
      await remote.close().catch(() => undefined)
      throw error
    }
    for (const uri of this.subscriptions)
      void this.internalRequest(remote, 'resources/subscribe', { uri }, 10_000).catch(
        () => undefined,
      )
    // A provisional or pre-restart list may differ from what this connector serves.
    if (this.provisional || this.everConnected)
      this.toClient({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
    if (this.everConnected && this.subscriptions.size)
      this.toClient({
        jsonrpc: '2.0',
        method: 'notifications/resources/updated',
        params: { uri: ACTIVITY_RESOURCE.uri },
      })
    this.provisional = false
    this.everConnected = true
    this.markAttempted()
    for (const resolve of this.waiters.splice(0)) resolve()
    void this.watch(generation, connection)
  }

  /** Detects a connector that exited or restarted while this session looked idle. */
  private async watch(generation: number, connection: ConnectorConnection) {
    while (generation === this.generation && this.state === 'connected') {
      await delay(2000)
      if (generation !== this.generation || this.state !== 'connected') return
      let current: ConnectorConnection | undefined
      try {
        current = await readConnection(this.directory, this.access)
      } catch {
        current = undefined
      }
      if (!current || current.token !== connection.token || current.url !== connection.url) {
        this.lost(current ? 'connector restarted' : 'connector stopped')
        return
      }
    }
  }

  private lost(reason: string) {
    if (this.state !== 'connected') return
    this.lastError = reason
    this.state = 'waiting'
    this.generation++
    const remote = this.remote
    this.remote = undefined
    this.connection = undefined
    this.remoteInit = undefined
    void remote?.close().catch(() => undefined)
    for (const [id, request] of this.inflight) {
      // Not resent: the connector may already have acted on it.
      if (request.method === 'tools/call')
        this.reply(id, {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Heard connector connection lost (${reason}) before this call finished. Check whether it took effect before retrying.`,
            },
          ],
        })
      else this.fail(id, `Heard connector connection lost (${reason}). Retry.`)
    }
    this.inflight.clear()
    this.ensureLoop()
  }

  async shutdown(reason: string) {
    if (this.state === 'closing') return
    this.state = 'closing'
    this.lastError = reason
    this.generation++
    const remote = this.remote
    this.remote = undefined
    if (remote) {
      // Free the connector session promptly, but never hang the client's shutdown on it.
      await Promise.race([remote.terminateSession().catch(() => undefined), hold(2000)])
      await remote.close().catch(() => undefined)
    }
    process.exit(0)
  }
}

/**
 * Stdio compatibility for runners whose MCP tools should use the supervised listener.
 * Returns false (without touching stdio) when no connector is running and `wait` is not set.
 */
export async function proxyConnectorMcp(
  directory: string,
  expected?: ConnectorExpectation,
  options: ProxyOptions = {},
): Promise<boolean> {
  const connection = await readConnection(directory, accessOf(expected))
  if (connection) assertConnectionMatches(connection, expected)
  else if (!options.wait) return false
  const proxy = new ConnectorProxy(directory, expected, {
    initializeWaitMs: options.initializeWaitMs ?? 400,
    callWaitMs: options.callWaitMs ?? 3000,
    maxBackoffMs: options.maxBackoffMs ?? 5000,
  })
  await proxy.start()
  return true
}
