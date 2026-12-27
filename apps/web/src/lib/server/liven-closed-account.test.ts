import { afterEach, expect, it, vi } from 'vitest'
import { DELETE } from '../../app/api/account/route'
import { encryptSecret } from './secrets'

const owner = '@member:heardme.app'
vi.mock('./env', () => ({
  serverEnv: () => ({
    SUPABASE_URL: 'https://database.example',
    SUPABASE_SERVICE_ROLE_KEY: 'test-only',
    APP_ENCRYPTION_KEY: '00'.repeat(32),
  }),
}))
vi.mock('./matrix-auth', () => ({ whoIs: async () => owner }))
vi.mock('./agent-deps', () => ({ realAgentDeps: () => ({ listByOwner: async () => [] }) }))
afterEach(() => vi.unstubAllGlobals())

const refresh = 'lvr_' + 'a'.repeat(43)
const credentials = () =>
  encryptSecret(
    JSON.stringify({
      access_token: 'lva_' + 'a'.repeat(43),
      refresh_token: refresh,
      token_type: 'Bearer',
      scope: 'draft:read',
      expires_in: 900,
    }),
  )

function service(connected: boolean, livenStatus = 200) {
  const deleted: string[] = [],
    revoked: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit) => {
    const url = new URL(input)
    if (url.pathname === '/oauth/revoke') {
      revoked.push(new URLSearchParams(String(init.body)).get('token')!)
      return Response.json({}, { status: livenStatus })
    }
    const table = url.pathname.split('/').at(-1)!
    if (init.method === 'DELETE')
      deleted.push(table + ' ' + (url.searchParams.get('owner_id') ?? ''))
    return Response.json(
      table === 'liven_account_connections' && connected ? [{ credentials: credentials() }] : [],
    )
  })
  return { deleted, revoked }
}
const close = () => DELETE({} as Parameters<typeof DELETE>[0])

it('closing an account removes its Liven access here and on Liven', async () => {
  const { deleted, revoked } = service(true)
  expect((await close()).status).toBe(200)
  expect(deleted).toContain('liven_account_connections eq.' + owner)
  expect(deleted).toContain('liven_account_attempts eq.' + owner)
  expect(revoked).toEqual([refresh])
})

it('still removes the saved access when Liven cannot be reached', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const { deleted } = service(true, 503)
  expect((await close()).status).toBe(200)
  expect(deleted).toContain('liven_account_connections eq.' + owner)
  expect(warn).toHaveBeenCalledOnce()
  warn.mockRestore()
})

it('does not contact Liven for an account that was never connected', async () => {
  const { revoked } = service(false)
  expect((await close()).status).toBe(200)
  expect(revoked).toEqual([])
})
