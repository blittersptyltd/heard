import { expect, it, vi } from 'vitest'
import { GET } from '@/app/ap/[username]/posts/[eventId]/route'
import { discoveryId, objectId, origin, domain } from './protocol'

vi.mock('../env', () => ({
  serverEnv: () => ({
    HOMESERVER_URL: 'http://matrix.test',
    HOMESERVER_SERVICE_USER: 'service',
    HOMESERVER_SERVICE_PASSWORD: 'fixture-password',
  }),
}))

const registration = vi.hoisted(() => vi.fn())
vi.mock('../supabase-admin', () => ({
  createAdminClient: () => ({ from: registration }),
}))

it('overlaps a single cold Matrix login with registration and preserves both public URL spellings', async () => {
  vi.useFakeTimers()
  vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', domain)
  vi.stubEnv('VERCEL_ENV', 'production')
  try {
    const username = 'demo'
    const actor = origin + '/ap/' + username
    const sender = '@' + username + ':' + domain
    const room_id = '!room'
    const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
    const select = vi.fn().mockReturnThis()
    const eq = vi.fn().mockReturnThis()
    registration.mockReturnValue({
      select,
      eq,
      abortSignal: vi.fn().mockReturnThis(),
      retry: vi.fn().mockReturnThis(),
      maybeSingle: async () => {
        await pause(350)
        return { data: { username, room_id, kind: 'Person', enabled: true } }
      },
    })
    const state = [
      ['au.heard.group', { kind: 'profile', audience: 'everyone' }],
      ['m.room.join_rules', { join_rule: 'public' }],
      ['m.room.history_visibility', { history_visibility: 'world_readable' }],
    ].map(([type, content]) => ({ type, content, sender, state_key: '' }))
    const event = {
      event_id: '$post',
      type: 'au.heard.post',
      sender,
      content: { body: 'Example' },
      origin_server_ts: Date.now(),
    }
    let logins = 0
    let reads = 0
    vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
      const path = url.pathname
      if (path.endsWith('/login')) {
        logins++
        await pause(120)
        return Response.json({ access_token: 'ordinary' })
      }
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer ordinary')
      reads++
      await pause(25)
      if (path.includes('/directory/')) return Response.json({ room_id })
      if (path.endsWith('/state')) return Response.json(state)
      if (path.includes('/context/')) return Response.json({ state, event })
      if (path.includes('/relations/')) return Response.json({ chunk: [] })
      throw Error('Unexpected read')
    })
    const start = Date.now()
    const ids = [objectId('$post', actor), discoveryId('$post', actor)]
    const replies = ids.map((id) =>
      GET(new Request(id), { params: Promise.resolve({ username, eventId: '$post' }) }),
    )
    await vi.runAllTimersAsync()
    for (const [i, response] of (await Promise.all(replies)).entries()) {
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.json()).toMatchObject({
        id: ids[i],
        type: 'Note',
        content: '<p>Example</p>',
      })
    }
    expect(logins).toBe(1)
    expect(registration).toHaveBeenCalledTimes(1)
    expect(select).toHaveBeenCalledWith('username,kind,room_id,enabled')
    expect(eq).toHaveBeenCalledWith('username', username)
    // A 350 ms registration overlaps a 120 ms login. The alias and policy
    // share one 25 ms round trip, then context and edits share another.
    expect(Date.now() - start).toBe(400)
    expect(reads).toBe(6)
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
})

vi.mock('@/lib/server/automation', () => ({ visiblePosts: async (posts: unknown[]) => posts }))
