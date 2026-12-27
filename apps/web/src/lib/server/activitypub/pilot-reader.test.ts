import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})
it('shares the worker session across reads, renews once and rejects a changed pilot room', async () => {
  vi.stubEnv('HEARD_INBOX_SECRET', 'test'.repeat(10))
  const { pilotReader, sessionPush } = await import('../../../../scripts/federation/direct')
  let room = '!profile'
  let count = 0
  const callback = vi.fn(async (_url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body))
    expect(payload.op).toBe('session')
    expect(sessionPush({ session: payload.nonce, room }, 'Bearer example' + ++count)).toBe(true)
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', callback)
  const read = vi.fn(
    async (_path: string, auth: string) =>
      new Response(null, { status: auth === 'Bearer example1' ? 401 : 200 }),
  )
  const load = pilotReader(room, read)
  expect(callback).not.toHaveBeenCalled()
  const results = await Promise.all([load('/state'), load('/context')])
  expect(results.map((r) => r.status)).toEqual([200, 200])
  expect(callback).toHaveBeenCalledTimes(2)
  expect((await pilotReader(room, read)('/state')).status).toBe(200)
  expect(callback).toHaveBeenCalledTimes(2)
  await expect(pilotReader('!other', read)('/state')).rejects.toThrow('room changed')
  room = '!changed'
  read.mockResolvedValueOnce(new Response(null, { status: 401 }))
  await expect(pilotReader('!profile', read)('/state')).rejects.toThrow('Room changed')
  expect(callback).toHaveBeenCalledTimes(3)
})
it('does not replace explicit credentials after an older caller receives a denial', async () => {
  const { pilotReader } = await import('../../../../scripts/federation/direct')
  const read = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
  await expect(pilotReader('!profile', read, 'Bearer old')('/state')).rejects.toThrow(
    'Expired session',
  )
  expect(read).toHaveBeenCalledExactlyOnceWith('/state', 'Bearer old')
})
