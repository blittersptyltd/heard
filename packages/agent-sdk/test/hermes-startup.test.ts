import { describe, expect, it, vi } from 'vitest'
import { HermesStartupError, nativeStartupFailure, waitForHermes } from '../src/hermes-startup.js'
import { HermesClient } from '../src/hermes-client.js'
import { HermesNativeClient } from '../src/hermes-native-client.js'

describe('Hermes startup readiness', () => {
  it('outlasts a supervisor start limit, then resumes without submitting anything', async () => {
    const hermes = {
      probe: vi.fn(),
      botSession: vi.fn(async () => 'existing-bot'),
      resetBridge: vi.fn(),
      submit: vi.fn(),
    }
    for (let i = 0; i < 15; i++)
      hermes.probe.mockRejectedValueOnce(new HermesStartupError('native_discovery_failed'))
    hermes.probe.mockResolvedValue(undefined)
    const waits: number[] = []
    const report = vi.fn()
    expect(
      await waitForHermes(hermes, {
        signal: new AbortController().signal,
        report,
        sleep: async (ms) => {
          waits.push(ms)
        },
      }),
    ).toBe(true)
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, ...Array(10).fill(30000)])
    expect(hermes.botSession).toHaveBeenCalledOnce()
    expect(hermes.submit).not.toHaveBeenCalled()
    expect(hermes.resetBridge).toHaveBeenCalledTimes(15)
    expect(report.mock.calls.at(-1)?.[0]).toContain('Resuming the existing Heard connection')
  })
  it('waits for Bot Chat after the gateway is ready without creating a session', async () => {
    const hermes = {
      probe: vi.fn(async () => {}),
      botSession: vi
        .fn()
        .mockRejectedValueOnce(new HermesStartupError('bot_chat_unavailable'))
        .mockResolvedValue('existing'),
      createSession: vi.fn(),
    }
    await waitForHermes(hermes, {
      signal: new AbortController().signal,
      report: vi.fn(),
      sleep: async () => {},
    })
    expect(hermes.probe).toHaveBeenCalledTimes(2)
    expect(hermes.createSession).not.toHaveBeenCalled()
  })
  it('does not wait indefinitely on authentication, configuration or unsupported gateway errors', async () => {
    for (const error of [
      new HermesStartupError('gateway_authentication_failed'),
      new HermesStartupError('gateway_capabilities_unsupported'),
      new HermesStartupError('native_imports_failed'),
      new HermesStartupError('bot_chat_ambiguous'),
      new Error('invalid local config'),
    ]) {
      const sleep = vi.fn()
      const probe = vi.fn().mockRejectedValue(error)
      await expect(
        waitForHermes(
          { probe, botSession: vi.fn() },
          { signal: new AbortController().signal, report: vi.fn(), sleep },
        ),
      ).rejects.toBe(error)
      expect(sleep).not.toHaveBeenCalled()
    }
  })
  it('aborts backoff promptly without another readiness check', async () => {
    const controller = new AbortController()
    const hermes = {
      probe: vi.fn().mockRejectedValue(new HermesStartupError('gateway_unavailable')),
      botSession: vi.fn(),
    }
    const result = waitForHermes(hermes, {
      signal: controller.signal,
      report: () => controller.abort(),
    })
    expect(await result).toBe(false)
    expect(hermes.probe).toHaveBeenCalledOnce()
    expect(hermes.botSession).not.toHaveBeenCalled()
  })
  it('does not announce readiness after a stop during the probe', async () => {
    const controller = new AbortController()
    const botSession = vi.fn()
    expect(
      await waitForHermes(
        {
          probe: async () => {
            controller.abort()
          },
          botSession,
        },
        { signal: controller.signal, report: vi.fn() },
      ),
    ).toBe(false)
    expect(botSession).not.toHaveBeenCalled()
  })
  it('classifies only allowlisted diagnostics', () => {
    expect(nativeStartupFailure('permission_denied')).toMatchObject({
      code: 'native_authentication_failed',
      retryable: false,
    })
    expect(nativeStartupFailure('native_discovery_failed')).toMatchObject({ retryable: true })
    expect(nativeStartupFailure('SECRET upstream body')).toBeUndefined()
  })
})
const peer = {
  url: 'http://127.0.0.1:8377',
  profile: 'default',
  token: 'PRIVATE-token-not-for-logs',
}

describe('gateway failure diagnostics', () => {
  it('distinguishes refused credentials from transient HTTP failures without reflecting bodies', async () => {
    for (const [status, code, retryable] of [
      [401, 'gateway_authentication_failed', false],
      [403, 'gateway_authentication_failed', false],
      [503, 'gateway_unavailable', true],
      [429, 'gateway_unavailable', true],
      [404, 'gateway_request_rejected', false],
    ] as const) {
      const client = new HermesClient(
        peer,
        vi.fn(async () => new Response('SECRET', { status })) as typeof fetch,
      )
      await expect(client.probe()).rejects.toMatchObject({ code, retryable })
      try {
        await client.probe()
      } catch (error) {
        expect(String(error)).not.toMatch(/SECRET|PRIVATE-token/)
      }
    }
  })
  it('retries connection failures but refuses invalid JSON and unsupported capabilities', async () => {
    const down = new HermesClient(
      peer,
      vi.fn().mockRejectedValue(new TypeError('SECRET network data')),
    )
    await expect(down.probe()).rejects.toMatchObject({
      code: 'gateway_unavailable',
      retryable: true,
    })
    const invalid = new HermesClient(
      peer,
      vi.fn(
        async () => new Response('not JSON', { headers: { 'content-type': 'application/json' } }),
      ) as typeof fetch,
    )
    await expect(invalid.probe()).rejects.toMatchObject({
      code: 'gateway_response_invalid',
      retryable: false,
    })
    const unsupported = new HermesClient(
      peer,
      vi.fn(async () => Response.json({ features: {} })) as typeof fetch,
    )
    await expect(unsupported.probe()).rejects.toMatchObject({
      code: 'gateway_capabilities_unsupported',
      retryable: false,
    })
  })
  it('distinguishes missing Bot Chat from ambiguous profile sessions in both transports', async () => {
    for (const count of [0, 2]) {
      const sessions = Array.from({ length: count }, (_, i) => ({
        id: `bot-${i}`,
        title: 'Bot Chat',
      }))
      const native = new HermesNativeClient(
        { python: '/test/python', source: '/test/source', home: '/test/home' },
        async () => ({ sessions }),
      )
      const http = new HermesClient(
        peer,
        vi.fn(async () => Response.json({ data: sessions })) as typeof fetch,
      )
      for (const client of [native, http])
        await expect(client.botSession()).rejects.toMatchObject({
          code: count ? 'bot_chat_ambiguous' : 'bot_chat_unavailable',
          retryable: !count,
        })
    }
  })
})
