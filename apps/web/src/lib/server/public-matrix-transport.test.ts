import { afterEach, expect, it, vi } from 'vitest'
import { publicMatrixRequest, warmCheckPool } from './public-matrix-transport'

const send = vi.hoisted(() => vi.fn())
vi.mock('undici', () => ({
  Pool: class {
    stats = { running: 0, pending: 0, connected: 0 }
    constructor(
      readonly origin: string,
      readonly options: object,
    ) {}
  },
  fetch: send,
}))
vi.mock('./env', () => ({ serverEnv: () => ({ HOMESERVER_URL: 'https://matrix.heardme.app' }) }))
const path = '/_matrix/client/v3/rooms/!profile/state'
afterEach(() => {
  send.mockReset()
  vi.unstubAllGlobals()
})

it('shares a pool across small requests, with fresh bodies and no redirect or denial retries', async () => {
  const fallback = vi.fn()
  vi.stubGlobal('fetch', fallback)
  send
    .mockResolvedValueOnce(Response.json({ audience: 'everyone' }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
  expect(await (await publicMatrixRequest(path, new Headers())).json()).toEqual({
    audience: 'everyone',
  })
  expect((await publicMatrixRequest(path, new Headers())).status).toBe(403)
  expect(send.mock.calls[0][1].dispatcher).toBe(send.mock.calls[1][1].dispatcher)
  expect(send.mock.calls[0][1]).toMatchObject({
    method: 'GET',
    redirect: 'error',
    cache: 'no-store',
  })
  await expect(publicMatrixRequest('@different.example/other', new Headers())).rejects.toThrow(
    'unexpected_matrix_origin',
  )
  expect(send).toHaveBeenCalledTimes(2)
  expect(fallback).not.toHaveBeenCalled()
})

it('recovers from a dropped connection only for reads and preserves the deadline', async () => {
  const fallback = vi.fn().mockResolvedValue(new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', fallback)
  send.mockRejectedValue(new Error('socket closed'))
  const headers = new Headers({ Authorization: 'Bearer ordinary' })
  expect((await publicMatrixRequest(path, headers)).status).toBe(404)
  expect(fallback.mock.calls[0][1].signal).toBe(send.mock.calls[0][1].signal)
  expect(fallback.mock.calls[0][1].headers.authorization).toBe('Bearer ordinary')
  await expect(
    publicMatrixRequest('/_matrix/client/v3/login', new Headers(), '{}'),
  ).rejects.toThrow('socket closed')
  expect(fallback).toHaveBeenCalledTimes(1)
})

it('keeps worker POSTs on separate, non-pipelined connections and never replays them', async () => {
  const fallback = vi.fn()
  vi.stubGlobal('fetch', fallback)
  send
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({}))
    .mockRejectedValueOnce(Error('lost response'))
  await publicMatrixRequest(path, new Headers())
  const check = '/_heard/federation/check'
  await publicMatrixRequest(check, new Headers(), '{}')
  await expect(publicMatrixRequest(check, new Headers(), '{}')).rejects.toThrow('lost response')
  const [read, first, second] = send.mock.calls.map(([, init]) => init.dispatcher)
  expect(first).not.toBe(read)
  expect(first).toBe(second)
  expect(first.options).toMatchObject({ connections: 4, pipelining: 1 })
  expect(read.options).toMatchObject({ connections: 2, pipelining: 6 })
  expect(fallback).not.toHaveBeenCalled()
})

it('warms the check dispatcher anonymously, never starts a second lane while busy', async () => {
  send.mockResolvedValueOnce(Response.json({ ok: true })).mockResolvedValueOnce(Response.json({}))
  expect(await warmCheckPool()).toEqual(expect.any(Number))
  await publicMatrixRequest(
    '/_heard/federation/check',
    new Headers({ authorization: 'Bearer example' }),
    '{}',
  )
  const [url, init] = send.mock.calls[0]
  expect(url.href).toBe('https://matrix.heardme.app/health')
  expect(init.headers).toEqual({ 'X-Railway-Debug': '1' })
  expect(init).toMatchObject({ method: 'GET', redirect: 'error', cache: 'no-store' })
  expect(init.dispatcher).toBe(send.mock.calls[1][1].dispatcher)
  init.dispatcher.stats.running = 1
  try {
    await warmCheckPool()
    init.dispatcher.stats.running = 0
    init.dispatcher.stats.connected = 1
    expect(await warmCheckPool(true)).toBeUndefined()
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    init.dispatcher.stats.connected = 0
    init.dispatcher.stats.running = 0
  }
})
