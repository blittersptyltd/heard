import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'

vi.mock('next/navigation', () => ({ usePathname: () => '/home' }))
vi.mock('@/components/device-approval-banner', () => ({ DeviceApprovalBanner: () => null }))

import { AppHeader } from './app-header'
import { OPERATIONS_LABEL, OperationsLink } from './operations-link'
import { isOperator } from '@/lib/client/operator-api'

const profile = { userId: '@brad:heardme.app', displayName: 'Brad', avatarUrl: null }
const header = (operator?: boolean) =>
  renderToStaticMarkup(<AppHeader heard={null} profile={profile} operator={operator} />)

describe('Heard Operations link', () => {
  it('is a cog to heard admin with the tooltip and label "Heard Operations"', () => {
    const html = renderToStaticMarkup(<OperationsLink />)
    expect(OPERATIONS_LABEL).toBe('Heard Operations')
    expect(html).toContain('href="/operator"')
    expect(html).toContain('title="Heard Operations"')
    expect(html).toContain('aria-label="Heard Operations"')
    expect(html).toContain('<svg aria-hidden="true"')
  })

  it('sits right after the heard logo for operators, and is absent for everyone else', () => {
    const html = header(true)
    const logo = html.indexOf('aria-label="heard"')
    const cog = html.indexOf('data-testid="operations-link"')
    const nav = html.indexOf('aria-label="Main navigation"')
    expect(logo).toBeGreaterThan(-1)
    expect(cog).toBeGreaterThan(logo)
    expect(cog).toBeLessThan(nav)
    expect(header(false)).not.toContain('operations-link')
    // Signed out, or before the server answers: no cog.
    expect(header()).not.toContain('operations-link')
  })

  it('is no longer in the Settings nav', () => {
    const html = header(true)
    const nav = html.slice(html.indexOf('aria-label="Main navigation"'))
    expect(nav).not.toContain('/operator')
  })
})

describe('isOperator', () => {
  afterEach(() => vi.unstubAllGlobals())
  const client = (userId: string) =>
    ({ userId, matrix: { getAccessToken: () => 'token' } }) as unknown as HeardClient

  it('asks the server once per account and caches the answer', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ operator: true }), {
          headers: { 'content-type': 'application/json' },
        }),
    )
    vi.stubGlobal('fetch', fetch)
    const heard = client('@op:heardme.app')
    expect(await isOperator(heard)).toBe(true)
    expect(await isOperator(heard)).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe('/api/operator?access=1')
  })

  it('treats errors and refusals as not an operator', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'forbidden' }), {
            status: 403,
            headers: { 'content-type': 'application/json' },
          }),
      ),
    )
    expect(await isOperator(client('@member:heardme.app'))).toBe(false)
  })
})
