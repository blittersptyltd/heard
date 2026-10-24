import 'server-only'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const MODEL = 'fal-ai/kling-video/v2.5-turbo/standard/image-to-video'
const QUEUE = 'https://queue.fal.run/fal-ai/kling-video'
export const animationSettingsSchema = z
  .object({
    apiKey: z.string().trim().max(512).default(''),
    enabled: z.boolean(),
    perUserDaily: z.number().int().min(1).max(10),
    globalDaily: z.number().int().min(1).max(100),
  })
  .strict()
export const animationInputSchema = z
  .object({
    consent: z.literal(true),
    image: z
      .string()
      .max(2_800_000)
      .regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/),
  })
  .strict()
export interface AnimationConfig {
  encrypted_key: string
  enabled: boolean
  per_user_daily: number
  global_daily: number
}
export interface AnimationJob {
  id: string
  user_id: string
  request_id: string | null
  status: string
  created_at: string
}
export interface AnimationDeps {
  config(): Promise<AnimationConfig | null>
  reserve(id: string, user: string): Promise<void>
  job(id: string, user: string): Promise<AnimationJob | null>
  update(id: string, values: { request_id?: string; status: string }): Promise<void>
  decrypt(value: string): string
  fetch: typeof fetch
}
export class AnimationError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}
async function providerJson(
  deps: AnimationDeps,
  key: string,
  url: string,
  body?: unknown,
): Promise<unknown> {
  const response = await deps.fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(25_000),
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new AnimationError(502, 'The animation provider could not complete this request.')
  return response.json()
}

export async function startAnimation(
  deps: AnimationDeps,
  user: string,
  input: unknown,
): Promise<string> {
  const parsed = animationInputSchema.safeParse(input)
  if (!parsed.success)
    throw new AnimationError(400, 'Choose a photo and confirm sharing it for animation.')
  const config = await deps.config()
  if (!config?.enabled) throw new AnimationError(503, 'Avatar animation is not enabled yet.')
  const id = randomUUID()
  // Counts failures too: never automatically resubmit an uncertain paid request.
  await deps.reserve(id, user)
  try {
    const result = z.object({ request_id: z.string().uuid() }).parse(
      await providerJson(
        deps,
        deps.decrypt(config.encrypted_key),
        `https://queue.fal.run/${MODEL}`,
        {
          image_url: parsed.data.image,
          prompt:
            'A subtle natural portrait animation. Gentle blink and slight friendly smile. Keep the same person, face, clothing and background. Stationary camera, no talking, no text. End in the starting pose for a seamless loop.',
          duration: '5',
          enable_safety_checker: true,
        },
      ),
    )
    await deps.update(id, { request_id: result.request_id, status: 'queued' })
    return id
  } catch {
    await deps.update(id, { status: 'failed' })
    throw new AnimationError(
      502,
      'Could not start the animation. This attempt counts toward the daily limit; it may have reached the provider.',
    )
  }
}

export function safeAnimationVideoUrl(value: string): string {
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !(url.hostname === 'fal.media' || url.hostname.endsWith('.fal.media'))
  )
    throw new AnimationError(502, 'The provider returned an unsupported video address.')
  return url.href
}

export async function animationResult(
  deps: AnimationDeps,
  user: string,
  id: string,
): Promise<{ status: string; url?: string }> {
  if (!z.string().uuid().safeParse(id).success) throw new AnimationError(400, 'Invalid animation.')
  const job = await deps.job(id, user)
  if (!job) throw new AnimationError(404, 'Animation not found.')
  if (job.status === 'failed')
    throw new AnimationError(502, 'This animation did not complete. You can try a new animation.')
  if (!job.request_id) return { status: 'queued' }
  const config = await deps.config()
  if (!config) throw new AnimationError(503, 'Animation is unavailable.')
  const key = deps.decrypt(config.encrypted_key)
  const base = `${QUEUE}/requests/${encodeURIComponent(z.string().uuid().parse(job.request_id))}`
  const status = z
    .object({
      status: z.enum(['IN_QUEUE', 'IN_PROGRESS', 'COMPLETED']),
      error: z.unknown().optional(),
    })
    .parse(await providerJson(deps, key, `${base}/status`))
  if (status.error) {
    await deps.update(id, { status: 'failed' })
    throw new AnimationError(502, 'The provider could not animate this photo.')
  }
  if (status.status !== 'COMPLETED') return { status: 'queued' }
  const result = z
    .object({ video: z.object({ url: z.string().url() }) })
    .parse(await providerJson(deps, key, base))
  const url = safeAnimationVideoUrl(result.video.url)
  await deps.update(id, { status: 'ready' })
  return { status: 'ready', url }
}

/** Bounded server-side download; provider URLs and keys never go to the browser. */
export async function downloadAnimation(
  deps: AnimationDeps,
  url: string,
): Promise<ReadableStream<Uint8Array>> {
  const res = await deps.fetch(safeAnimationVideoUrl(url), {
    redirect: 'error',
    signal: AbortSignal.timeout(25_000),
    cache: 'no-store',
  })
  if (!res.ok || !res.headers.get('content-type')?.startsWith('video/') || !res.body)
    throw new AnimationError(502, 'Could not load the animation.')
  const reader = res.body.getReader()
  let total = 0
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          if (!total) throw new AnimationError(502, 'The provider returned an empty animation.')
          controller.close()
          reader.releaseLock()
          return
        }
        total += value.byteLength
        if (total > 24 * 1024 * 1024)
          throw new AnimationError(413, 'The generated animation is too large.')
        controller.enqueue(value)
      } catch (error) {
        controller.error(error)
        await reader.cancel().catch(() => undefined)
      }
    },
    async cancel(reason) {
      await reader.cancel(reason)
    },
  })
}
