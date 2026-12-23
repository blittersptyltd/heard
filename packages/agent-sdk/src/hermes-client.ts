import { HermesStartupError } from './hermes-startup.js'
import { z } from 'zod'
import type { HermesTranscript, HermesLive } from './hermes-transcript.js'

export const hermesConfigSchema = z.object({
  url: z
    .string()
    .url()
    .refine((value) => {
      const url = new URL(value)
      return (
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname === '/'
      )
    }, 'Use a loopback Hermes gateway origin, without credentials or a path.'),
  profile: z.string().trim().min(1).max(100),
  token: z.string().trim().min(16).max(4096),
})
export type HermesConfig = z.infer<typeof hermesConfigSchema>
const sessionSchema = z.object({ id: z.string().min(1), title: z.string() })
export const hermesRunSchema = z.object({
  run_id: z.string().min(1),
  status: z.enum([
    'queued',
    'started',
    'running',
    'completed',
    'failed',
    'cancelled',
    'interrupted',
  ]),
  progress: z
    .enum(['working', 'searching', 'reading', 'tool', 'approval', 'input', 'replying', 'uncertain'])
    .optional(),
  output: z.string().max(500_000).optional(),
})
export type HermesRun = z.infer<typeof hermesRunSchema>
export const hermesImageSchema = z.object({
  path: z.string().min(1).max(4096),
  mime: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
})
export type HermesImage = z.infer<typeof hermesImageSchema>
export const MAX_CONTROL_IMAGES = 4
export const MAX_CONTROL_IMAGE_BYTES = 5 * 1024 * 1024
export class ControlMediaError extends Error {}
export const hermesControlsSchema = z.object({
  session: z
    .object({
      id: z.string().min(1).max(500),
      model: z.string().max(200).optional(),
      dedicated: z.boolean().default(false),
      canStartFresh: z.boolean(),
      resetMode: z.literal('in_place').optional(),
      mirror: z
        .object({
          status: z.enum(['syncing', 'live', 'stale']),
          lastSyncedAt: z.number().nonnegative(),
        })
        .optional(),
      reset: z
        .object({
          requestId: z.string().min(1).max(500),
          status: z.enum(['completed', 'uncertain', 'failed']),
        })
        .optional(),
      context: z
        .object({
          used: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
          limit: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        })
        .optional(),
    })
    .optional(),
  commands: z
    .array(
      z.object({
        name: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
        description: z.string().max(300),
      }),
    )
    .max(300),
  questions: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        generation: z.number().int().nonnegative(),
        question: z.string().min(1).max(16000),
        choices: z.array(z.string().min(1).max(4000)).max(50),
        multiSelect: z.boolean(),
      }),
    )
    .max(20)
    .optional(),
  approvals: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        generation: z.number().int().nonnegative(),
        description: z.string().max(4000),
        choices: z.array(z.enum(['once', 'deny'])).max(2),
      }),
    )
    .max(20),
})
export type HermesControls = z.infer<typeof hermesControlsSchema>
export const hermesCommandResultSchema = z.object({
  type: z.enum(['exec', 'plugin', 'send', 'skill', 'prefill', 'alias']),
  output: z.string().max(500_000).optional(),
  message: z.string().max(16000).optional(),
  target: z.string().max(1000).optional(),
})
export type HermesCommandResult = z.infer<typeof hermesCommandResultSchema>
export interface HermesTransport {
  readonly windowedHistory?: boolean
  displayImage?(session: string, id: string): Promise<{ data: string; mimetype: string } | null>
  live?(session: string): Promise<HermesLive>
  transcript?(session: string, cursor?: string): Promise<HermesTranscript>
  recent?(session: string): Promise<Pick<HermesTranscript, 'session' | 'rows'>>
  /** Stop only this admission, never whichever turn happens to be running. */
  cancel?(runId: string): Promise<HermesRun>
  /** Compact and refresh the canonical Bot Chat in place; never create a session. */
  resetContext?(session: string, requestId: string): Promise<void>

  controls?(session: string): Promise<HermesControls>
  command?(session: string, name: string, arg: string): Promise<HermesCommandResult>
  answer?(session: string, id: string, generation: number, answer: string): Promise<void>
  approve?(session: string, id: string, generation: number, choice: 'once' | 'deny'): Promise<void>
  stageImage?(session: string, bytes: Uint8Array, mime: string): Promise<HermesImage>
  resetBridge?(): void | Promise<void>
  close?(): void | Promise<void>
  probe(): Promise<void>
  botSession(): Promise<string>
  /** A local change hint only. Missing revision always requires a fresh page. */
  botSessionState?(): Promise<{ id: string; revision?: string }>
  submit(sessionId: string, text: string, key: string, images?: HermesImage[]): Promise<HermesRun>
  status(runId: string): Promise<HermesRun>
}

/** Existing Hermes peer API: the canonical Bot Chat retains execution ownership. */
export class HermesClient implements HermesTransport {
  private base: string
  private config: HermesConfig
  constructor(
    config: HermesConfig,
    private fetcher: typeof fetch = fetch,
  ) {
    this.config = hermesConfigSchema.parse(config)
    this.base = `${this.config.url.replace(/\/$/, '')}/p/${encodeURIComponent(this.config.profile)}`
  }
  private async request(path: string, body?: unknown, key?: string): Promise<unknown> {
    try {
      const response = await this.fetcher(`${this.base}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Authorization: `Bearer ${this.config.token}`,
          'Content-Type': 'application/json',
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
        await response.body?.cancel()
        throw new HermesStartupError(
          [401, 403].includes(response.status)
            ? 'gateway_authentication_failed'
            : [408, 425, 429].includes(response.status) || response.status >= 500
              ? 'gateway_unavailable'
              : response.ok
                ? 'gateway_response_invalid'
                : 'gateway_request_rejected',
        )
      }
      const reader = response.body?.getReader()
      if (!reader) throw new HermesStartupError('gateway_response_invalid')
      const chunks: Uint8Array[] = []
      let bytes = 0
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        bytes += value.length
        if (bytes > 1_000_000) {
          await reader.cancel()
          throw new HermesStartupError('gateway_response_invalid')
        }
        chunks.push(value)
      }
      try {
        return JSON.parse(Buffer.concat(chunks).toString()) as unknown
      } catch {
        throw new HermesStartupError('gateway_response_invalid')
      }
    } catch (error) {
      // Neither upstream error bodies nor credentials belong in logs or Heard messages.
      if (error instanceof HermesStartupError) throw error
      throw new HermesStartupError('gateway_unavailable')
    }
  }
  async probe() {
    const result = z
      .object({
        features: z.object({
          runs_idempotency: z.object({
            supported: z.literal(true),
            durable: z.literal(true),
          }),
        }),
      })
      .safeParse(await this.request('/v1/capabilities'))
    if (!result.success) throw new HermesStartupError('gateway_capabilities_unsupported')
  }
  async botSession() {
    const result = z
      .object({ data: z.array(sessionSchema) })
      .parse(await this.request('/api/sessions?limit=200&title=Bot%20Chat&include_hidden=1'))
    const sessions = result.data.filter((item) => item.title === 'Bot Chat')
    if (!sessions.length) throw new HermesStartupError('bot_chat_unavailable')
    if (sessions.length > 1) throw new HermesStartupError('bot_chat_ambiguous')
    return sessions[0]!.id
  }
  async submit(sessionId: string, text: string, key: string, images?: HermesImage[]) {
    if (images?.length)
      throw new ControlMediaError('This Hermes transport does not support images.')
    return hermesRunSchema.parse(
      await this.request('/v1/runs', { session_id: sessionId, input: text }, key),
    )
  }
  async status(runId: string) {
    const result = hermesRunSchema.parse(
      await this.request(`/v1/runs/${encodeURIComponent(runId)}`),
    )
    if (result.run_id !== runId) throw new Error('Hermes returned a different run.')
    return result
  }
}
