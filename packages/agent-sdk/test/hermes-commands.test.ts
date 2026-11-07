import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalStore } from '../src/local-store.js'
import { HermesCommands } from '../src/hermes-commands.js'

const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((fn) => fn()))
const config = {
  ownerUserId: '@owner:test',
  roomId: '!private:test',
  sessionId: 'bot',
  profile: 'test',
  gatewayUrl: 'http://localhost:1',
  activatedAt: 1000,
}
const message = {
  roomId: config.roomId,
  sender: config.ownerUserId,
  eventId: '$cmd',
  ts: 2000,
  body: '/status',
}
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-commands-'))
  const store = new LocalStore(join(dir, 'state.db'))
  cleanup.push(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const controls = {
    questions: [
      {
        id: 'q1',
        generation: 3,
        question: 'Which option?',
        choices: ['First', 'Second'],
        multiSelect: false,
      },
    ],
    commands: [{ name: 'status', description: 'Session status' }],
    approvals: [
      {
        id: 'prompt',
        generation: 3,
        description: 'Run tool?',
        choices: ['once', 'deny'] as ('once' | 'deny')[],
      },
    ],
  }
  const hermes = {
    controls: vi.fn(async () => controls),
    command: vi.fn(async () => ({ type: 'exec' as const, output: 'Idle' })),
    approve: vi.fn(async () => {}),
    answer: vi.fn(async () => {}),
    probe: vi.fn(),
    botSession: vi.fn(),
    submit: vi.fn(),
    status: vi.fn(),
  }
  const room = {
    authorised: vi.fn(async () => true),
    send: vi.fn(async () => {}),
    feedback: vi.fn(async () => {}),
  }
  const publish = vi.fn(async () => {}),
    enqueue = vi.fn()
  const make = () => new HermesCommands(store, config, hermes, room, publish, enqueue, () => 2000)
  return { controls, hermes, room, publish, enqueue, make }
}
it('uses native dispatch, deduplicates owner commands and never submits as chat', async () => {
  const x = setup(),
    c = x.make()
  expect(c.accept(message)).toBe(true)
  c.accept(message)
  await c.tick()
  const resumed = x.make()
  resumed.accept(message)
  await resumed.tick()
  expect(x.hermes.command).toHaveBeenCalledExactlyOnceWith('bot', 'status', '')
  expect(x.hermes.submit).not.toHaveBeenCalled()
  expect(x.room.send).toHaveBeenCalledWith('Idle', expect.any(String))
})
it('leaves normal prose untouched and ignores strangers, other rooms and old events', async () => {
  const x = setup(),
    c = x.make()
  expect(c.accept({ ...message, body: 'Please explain /status' })).toBe(false)
  for (const input of [
    { ...message, sender: '@stranger:test' },
    { ...message, roomId: '!other:test' },
    { ...message, ts: 999 },
  ])
    c.accept(input)
  await c.tick()
  expect(x.hermes.command).not.toHaveBeenCalled()
})
it('requires fresh room authorization before commands or capability disclosure', async () => {
  const x = setup(),
    c = x.make()
  c.accept(message)
  x.room.authorised.mockResolvedValue(false)
  await c.tick()
  expect(x.hermes.command).not.toHaveBeenCalled()
  expect(x.publish).not.toHaveBeenCalled()
})
it('rejects unadvertised commands and attachments without dispatch', async () => {
  const x = setup(),
    c = x.make()
  c.accept({ ...message, body: '/unknown' })
  await c.tick()
  c.accept({ ...message, eventId: '$image', imageCount: 1 })
  await c.tick()
  expect(x.hermes.command).not.toHaveBeenCalled()
  expect(x.room.send).toHaveBeenCalledTimes(2)
})
it('binds approval to exact live generation, prompt and allowed choice', async () => {
  const x = setup(),
    c = x.make()
  c.accept({ ...message, body: '/approve 3 prompt once' })
  await c.tick()
  expect(x.hermes.approve).toHaveBeenCalledExactlyOnceWith('bot', 'prompt', 3, 'once')
  expect(x.hermes.command).not.toHaveBeenCalled()
})
it.each([
  '/approve',
  '/approve 2 prompt once',
  '/approve 3 wrong once',
  '/approve 3 prompt always',
  '/always',
  '/cancel',
])('does not treat %s as an unbound approval', async (body) => {
  const x = setup(),
    c = x.make()
  c.accept({ ...message, body })
  await c.tick()
  expect(x.hermes.approve).not.toHaveBeenCalled()
  expect(x.hermes.command).not.toHaveBeenCalled()
})
it('does not repeat a command if the result message fails and the connector restarts', async () => {
  const x = setup(),
    c = x.make()
  c.accept(message)
  x.room.send.mockRejectedValueOnce(new Error('Offline'))
  await expect(c.tick()).rejects.toThrow('Offline')
  await x.make().tick()
  expect(x.hermes.command).toHaveBeenCalledTimes(1)
})
it('records uncertain native outcomes instead of retrying a mutation', async () => {
  const x = setup(),
    c = x.make()
  c.accept(message)
  x.hermes.command.mockRejectedValue(new Error('Disconnected'))
  await c.tick()
  await c.tick()
  expect(x.hermes.command).toHaveBeenCalledTimes(1)
  expect(x.room.send).toHaveBeenCalledWith(
    expect.stringContaining('not return a confirmed result'),
    expect.any(String),
  )
})
it('shows native unsupported refusal without model fallback', async () => {
  const x = setup(),
    c = x.make()
  c.accept(message)
  x.hermes.command.mockRejectedValue(new Error('unsupported_command'))
  await c.tick()
  expect(x.room.send).toHaveBeenCalledWith(
    expect.stringContaining('does not support'),
    expect.any(String),
  )
  expect(x.enqueue).not.toHaveBeenCalled()
})
it('publishes only validated session controls', async () => {
  const x = setup()
  await x.make().tick()
  expect(x.publish).toHaveBeenCalledWith(x.controls)
})

it('handles structured button approvals without exposing native IDs in the message body', async () => {
  const x = setup(),
    c = x.make()
  c.accept({
    ...message,
    body: 'Approve once',
    approval: { id: 'prompt', generation: 3, choice: 'once' },
  })
  await c.tick()
  expect(x.hermes.approve).toHaveBeenCalledExactlyOnceWith('bot', 'prompt', 3, 'once')
})

it('durably queues skill directives with the original source identity and no premature done', async () => {
  const x = setup(),
    c = x.make()
  x.hermes.command.mockResolvedValue({ type: 'skill', message: 'Resolved skill input' } as never)
  c.accept(message)
  await c.tick()
  expect(x.enqueue).toHaveBeenCalledWith(
    expect.objectContaining({ eventId: message.eventId, body: 'Resolved skill input' }),
  )
  expect(x.room.feedback).toHaveBeenCalledWith('queued', message.eventId)
  expect(x.room.feedback).not.toHaveBeenCalledWith('done', message.eventId)
})

it('explains unsupported MCP commands without submitting a model turn', async () => {
  const x = setup(),
    c = x.make()
  c.accept({ ...message, body: '/reload-mcp' })
  await c.tick()
  expect(x.hermes.command).not.toHaveBeenCalled()
  expect(x.enqueue).not.toHaveBeenCalled()
  expect(x.hermes.submit).not.toHaveBeenCalled()
  expect(x.room.send).toHaveBeenCalledWith(
    expect.stringContaining('Manage MCP connections in Hermes'),
    expect.any(String),
  )
})

it('leaves fresh-session actions to the serial turn queue', () => {
  const x = setup()
  expect(x.make().accept({ ...message, sessionAction: { expectedSession: 'bot' } })).toBe(false)
})

it('rejects an approval explicitly bound to an older session', async () => {
  const x = setup()
  const c = x.make()
  c.accept({
    ...message,
    approval: { id: 'prompt', generation: 3, choice: 'once', sessionId: 'old-session' },
  })
  await c.tick()
  expect(x.hermes.approve).not.toHaveBeenCalled()
  expect(x.room.send).toHaveBeenCalledWith(
    expect.stringContaining('session changed'),
    expect.any(String),
  )
})

it.each(['First', 'A custom answer', ''])(
  'answers a live question exactly once: %s',
  async (answer) => {
    const x = setup(),
      c = x.make()
    const request = {
      ...message,
      body: answer || 'Skip question',
      approval: { sessionId: 'bot', id: 'q1', generation: 3, answer },
    }
    c.accept(request)
    c.accept(request)
    await c.tick()
    const resumed = x.make()
    resumed.accept(request)
    await resumed.tick()
    expect(x.hermes.answer).toHaveBeenCalledExactlyOnceWith('bot', 'q1', 3, answer)
    expect(x.hermes.command).not.toHaveBeenCalled()
    expect(x.enqueue).not.toHaveBeenCalled()
  },
)
it.each([
  { sessionId: 'old', id: 'q1', generation: 3 },
  { sessionId: 'bot', id: 'old', generation: 3 },
  { sessionId: 'bot', id: 'q1', generation: 2 },
])('rejects stale question identity %j', async (identity) => {
  const x = setup(),
    c = x.make()
  c.accept({ ...message, body: 'First', approval: { ...identity, answer: 'First' } })
  await c.tick()
  expect(x.hermes.answer).not.toHaveBeenCalled()
})
it('never replays an uncertain native question response after restart', async () => {
  const x = setup(),
    c = x.make()
  x.hermes.answer.mockRejectedValueOnce(new Error('connection lost'))
  const request = {
    ...message,
    body: 'First',
    approval: { sessionId: 'bot', id: 'q1', generation: 3, answer: 'First' },
  }
  c.accept(request)
  await c.tick()
  const resumed = x.make()
  resumed.accept(request)
  await resumed.tick()
  expect(x.hermes.answer).toHaveBeenCalledTimes(1)
  expect(x.room.send).toHaveBeenCalledWith(
    expect.stringContaining('not repeat it automatically'),
    expect.any(String),
  )
})
