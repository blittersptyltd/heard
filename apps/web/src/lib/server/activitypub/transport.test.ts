import { EventEmitter } from 'node:events'
import { generateKeyPairSync } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { exchange } from './transport'

const { resolve, send } = vi.hoisted(() => ({ resolve: vi.fn(), send: vi.fn() }))
vi.mock('node:dns/promises', () => ({ lookup: resolve }))
vi.mock('node:https', async (original) => ({
  ...(await original<typeof import('node:https')>()),
  request: send,
}))

const actor = 'https://remote.example/users/test'
const pin = { address: '93.184.216.34', family: 4 }
function response(status = 200) {
  return (_url: URL, _options: unknown, callback: (res: EventEmitter) => void) =>
    Object.assign(new EventEmitter(), {
      end() {
        const res = Object.assign(new EventEmitter(), { statusCode: status, destroy: vi.fn() })
        callback(res)
        res.emit('data', Buffer.from('actor'))
        res.emit('end')
      },
    })
}
function stale() {
  const req = Object.assign(new EventEmitter(), {
    reusedSocket: true,
    end() {
      req.emit('error', Object.assign(new Error('reset'), { code: 'ECONNRESET' }))
    },
  })
  return req
}
beforeEach(() => {
  resolve.mockReset().mockResolvedValue([pin])
  send.mockReset().mockImplementation(response())
})

it('only pools reads on the same TLS host and freshly validated address', async () => {
  await exchange(actor, null)
  await exchange(actor + '/other', null)
  resolve.mockResolvedValueOnce([{ ...pin, address: '93.184.216.35' }])
  await exchange(actor, null)
  await exchange('https://second.example/users/test', null)
  resolve.mockResolvedValueOnce([pin, { address: '127.0.0.1', family: 4 }])
  await expect(exchange(actor, null)).rejects.toThrow('Invalid destination')
  expect(resolve).toHaveBeenCalledTimes(5)
  expect(send).toHaveBeenCalledTimes(4)
  const agent = send.mock.calls[0][1].agent
  const names = send.mock.calls.map(([url, options]) => {
    expect(options.agent).toBe(agent)
    const pinned = vi.fn()
    options.lookup(url.hostname, {}, pinned)
    expect(pinned).toHaveBeenCalledWith(null, options.publicPin, 4)
    return agent.getName({ ...options, host: url.hostname })
  })
  expect(names[0]).toBe(names[1])
  expect(new Set(names).size).toBe(3)
})

it('retries a reset idle read once with the same pin and deadline, never writes or redirects', async () => {
  send.mockImplementationOnce(stale)
  expect((await exchange(actor, null)).toString()).toBe('actor')
  expect(send.mock.calls[1][1].agent).toBe(false)
  expect(send.mock.calls[1][1].signal).toBe(send.mock.calls[0][1].signal)
  expect(resolve).toHaveBeenCalledTimes(1)
  send.mockImplementationOnce(response(302))
  await expect(exchange(actor, null)).rejects.toThrow('302')
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString()
  send.mockImplementationOnce(stale)
  await expect(exchange(actor, key, { type: 'Follow' })).rejects.toThrow('reset')
  expect(send.mock.calls[3][1]).toMatchObject({ method: 'POST', agent: false })
  expect(send).toHaveBeenCalledTimes(4)
})

it('sends signed deliveries over a pinned connection without retrying ambiguous writes', async () => {
  const { sendSigned, signedHeaders } = await import('./transport')
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString()
  const activity = { type: 'Like', actor: 'https://local.example/ap/demo' }
  const headers = signedHeaders(new URL(actor), key, Buffer.from(JSON.stringify(activity)))
  await expect(sendSigned(actor, { type: 'Undo' }, headers)).rejects.toThrow()
  await expect(sendSigned('https://other.example/inbox', activity, headers)).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
  await sendSigned(actor, activity, headers)
  send.mockImplementationOnce(stale)
  await expect(sendSigned(actor, activity, headers)).rejects.toThrow('reset')
  expect(send.mock.calls).toHaveLength(2)
  expect(send.mock.calls[0][1].agent).toBeTruthy()
  expect(send.mock.calls[0][1].headers.authorization).toBeUndefined()
})

it('keeps pinned sockets warm between actions and leaves capacity for new hosts', async () => {
  await exchange(actor, null)
  const agent = send.mock.calls[0][1].agent
  expect(agent.options.timeout).toBe(45000)
  const socket = { destroy: vi.fn() }
  const active = { destroy: vi.fn() }
  // Only invoke the idle-cap handler, without asking Node to connect.
  const limit = agent.listeners('free').at(-1)
  agent.freeSockets.peer = [socket]
  limit(socket)
  expect(socket.destroy).not.toHaveBeenCalled()
  agent.freeSockets.others = Array.from({ length: 24 }, () => ({}))
  try {
    limit(active)
    expect(active.destroy).not.toHaveBeenCalled()
    limit(socket)
    expect(socket.destroy).toHaveBeenCalledOnce()
  } finally {
    delete agent.freeSockets.peer
    delete agent.freeSockets.others
  }
})
