import { afterEach, expect, it, vi } from 'vitest'
import turbo from '../../../../../../turbo.json'
import nextConfig from '../../../../next.config'

afterEach(() => {
  vi.unstubAllEnvs()
})

it('only bypasses the Railway inbox rewrite with the explicit build flag and route hint', async () => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  const { unstable_getResponseFromNextConfig, isRewrite } =
    await import('next/experimental/testing/server')
  vi.stubEnv('HEARD_INBOX_DIRECT', '1')
  vi.stubEnv('HEARD_DIRECT_PEERS', '')
  const rewritten = async (hint: string) =>
    isRewrite(
      await unstable_getResponseFromNextConfig({
        nextConfig,
        url: 'https://heardme.app/ap/braddown/inbox',
        headers: { signature: 'test', ...(hint ? { 'x-heard-route': hint } : {}) },
      }),
    )
  expect(await rewritten('direct-v1')).toBe(true)
  vi.stubEnv('HEARD_DIRECT_PEERS', 'town.example')
  expect(await rewritten('')).toBe(true)
  expect(await rewritten('other')).toBe(true)
  expect(await rewritten('direct-v1')).toBe(false)
})

it('passes the peer list into the production build and changes the build cache key', () => {
  expect(turbo.tasks.build.env).toContain('HEARD_DIRECT_PEERS')
})

it('keeps peer registrations in Sydney for both post spellings and routes other reads normally', async () => {
  const { unstable_getResponseFromNextConfig, getRewrittenUrl } =
    await import('next/experimental/testing/server')
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'heardme.app')
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  vi.stubEnv('HEARD_INBOX_DIRECT', '1')
  vi.stubEnv('HEARD_DIRECT_PEERS', 'town.example')
  const hint = { 'x-heard-route': 'direct-v1', signature: 'test' }
  for (const [prefix, form] of [
    ['%24', 'encoded'],
    ['$', 'literal'],
  ]) {
    const url = 'https://heardme.app/ap/demo/posts/' + prefix + 'abc_1'
    const rewritten = async (headers: Record<string, string>) =>
      getRewrittenUrl(await unstable_getResponseFromNextConfig({ nextConfig, url, headers }))
    const original = 'https://matrix.heardme.app/_heard/public-post/demo/' + form + '/abc_1'
    expect(await rewritten({ signature: 'test' })).toBe(original)
    expect(await rewritten({ 'x-heard-route': 'direct-v1' })).toBe(original)
    expect(await rewritten(hint)).toBe(
      'https://heardme.app/api/activitypub/peer-post/demo/' + form + '/abc_1',
    )
  }
})
