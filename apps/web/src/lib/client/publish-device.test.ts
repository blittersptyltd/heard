import { describe, expect, it } from 'vitest'
import { mintPublishCredential } from './publish-device'

const session = {
  homeserverUrl: 'http://hs.test',
  accessToken: 'browser-token',
  deviceId: 'BROWSER',
}

function recorder(
  handle: (url: string, init: RequestInit | undefined, calls: RequestInit[]) => Promise<Response>,
): { fetchImpl: typeof fetch; calls: RequestInit[] } {
  const calls: RequestInit[] = []
  const fetchImpl: typeof fetch = async (url, init) => {
    calls.push(init ?? {})
    return handle(String(url), init, calls)
  }
  return { fetchImpl, calls }
}

describe('mintPublishCredential', () => {
  it('mints a dedicated device when the homeserver returns a login token', async () => {
    const { fetchImpl, calls } = recorder(async (url) => {
      if (url.endsWith('/login/get_token')) return Response.json({ login_token: 'short' })
      return Response.json({
        access_token: 'publish-token',
        device_id: 'PUBLISH',
        user_id: '@brad:localhost',
      })
    })
    const cred = await mintPublishCredential(session, 'Elon', fetchImpl)
    expect(cred).toEqual({ accessToken: 'publish-token', deviceId: 'PUBLISH', dedicated: true })
    expect(JSON.parse(String(calls[1]?.body))).toMatchObject({
      type: 'm.login.token',
      token: 'short',
      initial_device_display_name: 'heard publish · Elon',
    })
  })

  it('completes a dummy UIAA challenge, then mints the device', async () => {
    let n = 0
    const { fetchImpl, calls } = recorder(async (url) => {
      if (url.endsWith('/login/get_token')) {
        n += 1
        if (n === 1) {
          return Response.json(
            { session: 'uia', flows: [{ stages: ['m.login.dummy'] }] },
            { status: 401 },
          )
        }
        return Response.json({ login_token: 'short' })
      }
      return Response.json({ access_token: 'publish-token', device_id: 'PUBLISH' })
    })
    const cred = await mintPublishCredential(session, 'Elon', fetchImpl)
    expect(cred.dedicated).toBe(true)
    expect(JSON.parse(String(calls[1]?.body))).toEqual({
      auth: { type: 'm.login.dummy', session: 'uia' },
    })
  })

  it('falls back to the current session when minting needs a password', async () => {
    const { fetchImpl, calls } = recorder(async () =>
      Response.json({ session: 'uia', flows: [{ stages: ['m.login.password'] }] }, { status: 401 }),
    )
    const cred = await mintPublishCredential(session, 'Elon', fetchImpl)
    expect(cred).toEqual({ accessToken: 'browser-token', deviceId: 'BROWSER', dedicated: false })
    expect(calls).toHaveLength(1)
  })

  it('falls back when the homeserver cannot be reached', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error('offline')
    }
    const cred = await mintPublishCredential(session, 'Elon', fetchImpl)
    expect(cred.dedicated).toBe(false)
    expect(cred.accessToken).toBe('browser-token')
  })
})
