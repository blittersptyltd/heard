import { describe, expect, it, vi } from 'vitest'
import {
  startAnimation,
  animationResult,
  downloadAnimation,
  safeAnimationVideoUrl,
  type AnimationDeps,
} from './avatar-animation'
const USER = '@alice:localhost'
const ID = '986f6811-5268-4e62-8aa4-e98bbdff4f8e'
const REQUEST = '4684185e-e55e-421a-80e8-02c525a6a4d6'
const json = (value: unknown) => Response.json(value)
function deps(overrides: Partial<AnimationDeps> = {}): AnimationDeps {
  return {
    config: vi.fn(async () => ({
      encrypted_key: 'encrypted',
      enabled: true,
      per_user_daily: 2,
      global_daily: 20,
    })),
    reserve: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    job: vi.fn(async () => ({
      id: ID,
      user_id: USER,
      request_id: REQUEST,
      status: 'queued',
      created_at: new Date().toISOString(),
    })),
    decrypt: vi.fn(() => 'secret'),
    fetch: vi.fn(async () => json({ request_id: REQUEST })),
    ...overrides,
  }
}
const input = { consent: true, image: 'data:image/jpeg;base64,YQ==' }
describe('AI avatar safety boundaries', () => {
  it('requires explicit consent before reserving or sending the photo', async () => {
    const d = deps()
    await expect(startAnimation(d, USER, { ...input, consent: false })).rejects.toThrow(
      'confirm sharing',
    )
    expect(d.reserve).not.toHaveBeenCalled()
    expect(d.fetch).not.toHaveBeenCalled()
  })
  it('does not send the photo when disabled or over quota', async () => {
    const d = deps({
      reserve: vi.fn(async () => {
        throw new Error('rate_limited')
      }),
    })
    await expect(startAnimation(d, USER, input)).rejects.toThrow('rate_limited')
    expect(d.fetch).not.toHaveBeenCalled()
    const off = deps({ config: vi.fn(async () => null) })
    await expect(startAnimation(off, USER, input)).rejects.toThrow('not enabled')
    expect(off.reserve).not.toHaveBeenCalled()
  })
  it('uses the fixed model and prompt, and retains an owned job', async () => {
    const d = deps()
    const id = await startAnimation(d, USER, input)
    expect(d.reserve).toHaveBeenCalledWith(id, USER)
    expect(d.update).toHaveBeenCalledWith(id, { request_id: REQUEST, status: 'queued' })
    const [url, options] = vi.mocked(d.fetch).mock.calls[0]!
    expect(url).toContain('/v2.5-turbo/standard/image-to-video')
    expect(JSON.parse(options?.body as string)).toMatchObject({
      duration: '5',
      enable_safety_checker: true,
    })
  })
  it('never retries an uncertain paid submission', async () => {
    const d = deps({
      fetch: vi.fn(async () => {
        throw new Error('timeout')
      }),
    })
    await expect(startAnimation(d, USER, input)).rejects.toThrow('counts toward')
    expect(d.fetch).toHaveBeenCalledTimes(1)
    expect(d.update).toHaveBeenCalledWith(expect.any(String), { status: 'failed' })
  })
  it('checks job ownership before contacting the provider', async () => {
    const d = deps({ job: vi.fn(async () => null) })
    await expect(animationResult(d, '@bob:localhost', ID)).rejects.toThrow('not found')
    expect(d.job).toHaveBeenCalledWith(ID, '@bob:localhost')
    expect(d.fetch).not.toHaveBeenCalled()
  })
  it('uses owner/app queue paths and does not expose arbitrary result URLs', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({ status: 'COMPLETED' }))
      .mockResolvedValueOnce(json({ video: { url: 'https://v3.fal.media/files/avatar.mp4' } }))
    const d = deps({ fetch: fetcher })
    expect(await animationResult(d, USER, ID)).toEqual({
      status: 'ready',
      url: 'https://v3.fal.media/files/avatar.mp4',
    })
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      `https://queue.fal.run/fal-ai/kling-video/requests/${REQUEST}/status`,
    )
  })
  it('rejects internal hosts, credentials, ports and lookalike domains', () => {
    for (const url of [
      'http://v3.fal.media/x',
      'https://127.0.0.1/x',
      'https://fal.media.evil.com/x',
      'https://user:pass@fal.media/x',
      'https://fal.media:444/x',
    ])
      expect(() => safeAnimationVideoUrl(url)).toThrow()
  })
  it('rejects HTML/empty provider responses and never follows media redirects', async () => {
    const d = deps({
      fetch: vi.fn(async () => new Response('html', { headers: { 'content-type': 'text/html' } })),
    })
    await expect(startAnimation(d, USER, input)).rejects.toThrow('Could not start')
    await expect(downloadAnimation(d, 'https://v3.fal.media/a.mp4')).rejects.toThrow(
      'Could not load',
    )
    expect(vi.mocked(d.fetch).mock.calls.at(-1)?.[1]?.redirect).toBe('error')
  })
  it('streams video and rejects empty or oversized bodies', async () => {
    for (const size of [3, 0, 25 * 1024 * 1024]) {
      const d = deps({
        fetch: vi.fn(
          async () =>
            new Response(new Uint8Array(size), {
              headers: { 'content-type': 'video/mp4' },
            }),
        ),
      })
      const stream = await downloadAnimation(d, 'https://v3.fal.media/a.mp4')
      const body = new Response(stream).arrayBuffer()
      if (size === 3) expect((await body).byteLength).toBe(3)
      else await expect(body).rejects.toThrow(size ? 'too large' : 'empty animation')
    }
  })
})

describe('Google avatar generation', () => {
  function googleDeps(overrides: Partial<AnimationDeps> = {}): AnimationDeps {
    const d = deps()
    return deps({
      config: vi.fn(async () => ({
        provider: 'google' as const,
        encrypted_key: 'google-key',
        enabled: true,
        per_user_daily: 2,
        global_daily: 20,
      })),
      job: vi.fn(async () => ({
        ...(await d.job(ID, USER))!,
        provider: 'google' as const,
        encrypted_key: 'snapshot',
        request_id: 'v1_google-job',
      })),
      ...overrides,
    })
  }
  it('requires consent to the selected provider before reserving', async () => {
    const d = googleDeps()
    await expect(startAnimation(d, USER, input)).rejects.toThrow('provider changed')
    expect(d.reserve).not.toHaveBeenCalled()
    expect(d.fetch).not.toHaveBeenCalled()
  })
  it('submits the saved photo to the supported Google model, never a retired Veo model', async () => {
    const d = googleDeps({ fetch: vi.fn(async () => json({ id: 'v1_google-job' })) })
    await startAnimation(d, USER, { ...input, provider: 'google' })
    const [url, options] = vi.mocked(d.fetch).mock.calls[0]!
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(options?.headers).toMatchObject({ 'x-goog-api-key': 'secret' })
    expect(JSON.parse(options?.body as string)).toMatchObject({
      model: 'gemini-omni-1.1-flash',
      background: true,
      input: [{ type: 'image', data: 'YQ==', mime_type: 'image/jpeg' }, { type: 'text' }],
    })
    expect(d.update).toHaveBeenCalledWith(expect.any(String), {
      request_id: 'v1_google-job',
      status: 'queued',
    })
  })
  it('uses the job credential after the admin changes providers', async () => {
    const d = googleDeps({
      config: vi.fn(async () => null),
      fetch: vi.fn(async () => json({ status: 'in_progress' })),
    })
    expect(await animationResult(d, USER, ID)).toEqual({ status: 'queued' })
    expect(d.decrypt).toHaveBeenCalledWith('snapshot')
    expect(d.config).not.toHaveBeenCalled()
  })
  it('retrieves REST video content only from model output', async () => {
    const d = googleDeps({
      fetch: vi.fn(async () =>
        json({
          status: 'completed',
          steps: [
            {
              type: 'user_input',
              content: [{ type: 'video', mime_type: 'video/mp4', data: 'YmFk' }],
            },
            {
              type: 'model_output',
              content: [{ type: 'video', mime_type: 'video/mp4', data: 'YQ==' }],
            },
          ],
        }),
      ),
    })
    const result = await animationResult(d, USER, ID)
    expect(result.status).toBe('ready')
    expect(Array.from(result.video!)).toEqual([97])
    expect(result.url).toBeUndefined()
  })
  it.each(['failed', 'cancelled', 'completed'])(
    'fails safely for %s without a video',
    async (status) => {
      const d = googleDeps({ fetch: vi.fn(async () => json({ status })) })
      await expect(animationResult(d, USER, ID)).rejects.toThrow('could not generate')
      expect(d.update).toHaveBeenCalledWith(ID, { status: 'failed' })
    },
  )
  it('does not retry or expose provider errors and credentials', async () => {
    const d = googleDeps({
      fetch: vi.fn(async () => new Response('secret-key-provider-error', { status: 403 })),
    })
    await expect(startAnimation(d, USER, { ...input, provider: 'google' })).rejects.toThrow(
      'counts toward',
    )
    expect(d.fetch).toHaveBeenCalledTimes(1)
  })
})
