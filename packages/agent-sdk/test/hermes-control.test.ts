import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { HeardAgent } from '../src/agent.js'
import { LocalStore } from '../src/local-store.js'
import { HermesControl, controlConfigSchema } from '../src/hermes-control.js'
import { HermesClient, hermesConfigSchema } from '../src/hermes-client.js'
import { HermesDesktopSync } from '../src/hermes-desktop-sync.js'
import { isPrivateControlRoom } from '../src/hermes-room.js'
import type { HermesRun } from '../src/hermes-client.js'

const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((fn) => fn()))
const config = {
  ownerUserId: '@owner:test',
  socialUserId: '@persona:test',
  roomId: '!control:test',
  sessionId: 'bot-session',
  profile: 'demo',
  gatewayUrl: 'http://127.0.0.1:8377',
  activatedAt: 1000,
}
const message = {
  roomId: config.roomId,
  eventId: '$one',
  sender: config.ownerUserId,
  body: 'Inspect configuration',
  ts: 1001,
}
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-hermes-'))
  const store = new LocalStore(join(dir, 'state.db'))
  cleanup.push(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  let now = 2000
  const hermes = {
    probe: vi.fn(async () => {}),
    botSession: vi.fn(async () => config.sessionId),
    submit: vi.fn(async (): Promise<HermesRun> => ({ run_id: 'r1', status: 'queued' })),
    status: vi.fn(async (): Promise<HermesRun> => ({
      run_id: 'r1',
      status: 'completed',
      output: 'Done.',
    })),
  }
  const room = {
    authorised: vi.fn(async () => true),
    send: vi.fn(async (text: string, id: string) => {
      void text
      void id
    }),
  }
  const make = () => new HermesControl(store, config, hermes, room, () => now)
  return {
    store,
    hermes,
    room,
    make,
    advance: (ms: number) => {
      now += ms
    },
  }
}
it('compacts shared Bot Chat in place, keeps history and resumes the next message after restart', async () => {
  const x = setup()
  const resetContext = vi.fn(async () => {})
  const createSession = vi.fn()
  const transport = { ...x.hermes, resetContext, createSession }
  const make = () => new HermesControl(x.store, config, transport, x.room, () => 2000, 0, true)
  let c = make()
  c.accept({ ...message, sessionAction: { expectedSession: config.sessionId } })
  c.accept({ ...message, eventId: '$after', ts: 1002, body: 'Can you hear me?' })
  await c.tick()
  expect(resetContext).toHaveBeenCalledExactlyOnceWith(
    config.sessionId,
    expect.stringContaining('heard-reset-'),
  )
  expect(createSession).not.toHaveBeenCalled()
  expect(c.sessionId).toBe(config.sessionId)
  expect(x.room.send).toHaveBeenCalledWith(
    'Started a fresh Hermes context. Your Heard history is unchanged.',
    expect.any(String),
  )
  c = make()
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledExactlyOnceWith(
    config.sessionId,
    'Can you hear me?',
    expect.any(String),
    undefined,
  )
})

it('does not repeat Reset after uncertain execution or failed reply delivery', async () => {
  const x = setup()
  const resetContext = vi.fn().mockRejectedValueOnce(new Error('native_response_timeout'))
  const make = () => new HermesControl(x.store, config, { ...x.hermes, resetContext }, x.room)
  let c = make()
  c.accept({ ...message, sessionAction: { expectedSession: config.sessionId } })
  c.accept({ ...message, eventId: '$after', body: 'Next message' })
  await expect(c.tick()).rejects.toThrow('native_response_timeout')
  x.room.send.mockRejectedValueOnce(new Error('Matrix offline'))
  await expect(make().tick()).rejects.toThrow('Matrix offline')
  c = make()
  await c.tick()
  await c.tick()
  expect(resetContext).toHaveBeenCalledOnce()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  expect(x.room.send.mock.calls.some(([text]) => text.includes('could not confirm'))).toBe(true)
})

it('atomically follows the canonical Bot Chat with queued work and survives stale JSON on restart', async () => {
  const x = setup()
  const transport = { ...x.hermes, resetContext: vi.fn() }
  let c = new HermesControl(x.store, config, transport, x.room)
  const namespace = x.store.get<string>('hermes_control_namespace')!
  c.accept(message)
  x.hermes.botSession.mockResolvedValue('new-bot')
  await c.reconcileBotSession()
  expect(x.store.get<{ sessionId: string }>('hermes_control_config')?.sessionId).toBe('new-bot')
  expect(x.store.get('hermes_control_namespace')).toBe(namespace)
  c = new HermesControl(x.store, config, transport, x.room) // JSON mirror still has old ID
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledExactlyOnceWith(
    'new-bot',
    message.body,
    expect.any(String),
    undefined,
  )
  new HermesControl(x.store, { ...config, sessionId: 'new-bot' }, transport, x.room).accept(message)
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  for (const patch of [
    { profile: 'another' },
    { gatewayUrl: 'http://127.0.0.1:9999' },
    { ownerUserId: '@other:test' },
    { roomId: '!other:test' },
  ])
    expect(() => new HermesControl(x.store, { ...config, ...patch }, transport, x.room)).toThrow(
      'binding',
    )
})

it('keeps an admitted run on its original receipt when canonical Bot Chat changes', async () => {
  const x = setup()
  const transport = { ...x.hermes, resetContext: vi.fn() }
  const c = new HermesControl(x.store, config, transport, x.room)
  x.hermes.status.mockResolvedValueOnce({ run_id: 'r1', status: 'running' })
  c.accept(message)
  await c.tick()
  x.hermes.botSession.mockResolvedValue('new-bot')
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  expect(x.hermes.status).toHaveBeenLastCalledWith('r1')
  expect(x.room.send).toHaveBeenCalledWith('Done.', expect.stringContaining(':result:0'))
  await c.tick() // The next idle check reconciles the canonical chat.
  expect(c.sessionId).toBe('new-bot')
})

it('rolls back session, binding and queued targets together if persistence fails', async () => {
  const x = setup()
  const c = new HermesControl(x.store, config, { ...x.hermes, resetContext: vi.fn() }, x.room)
  c.accept(message)
  const before = x.store.db.prepare('SELECT key, value FROM local_state ORDER BY key').all()
  x.hermes.botSession.mockResolvedValue('new-bot')
  const set = x.store.set.bind(x.store)
  const spy = vi.spyOn(x.store, 'set').mockImplementation((key, value) => {
    if (key === 'hermes_control_binding') throw new Error('disk failure')
    set(key, value)
  })
  await expect(c.reconcileBotSession()).rejects.toThrow('disk failure')
  expect(c.sessionId).toBe(config.sessionId)
  expect(x.store.db.prepare('SELECT key, value FROM local_state ORDER BY key').all()).toEqual(
    before,
  )
  spy.mockRestore()
})

it('does not repeat a claimed reset after a crash before its acknowledgement', async () => {
  const x = setup()
  const resetContext = vi.fn()
  let c = new HermesControl(x.store, config, { ...x.hermes, resetContext }, x.room)
  c.accept({ ...message, sessionAction: { expectedSession: config.sessionId } })
  const prefix = `hermes_control:${x.store.get<string>('hermes_control_namespace')}:`
  const id = x.store.get<string[]>(prefix + 'queue')![0]!
  x.store.set(prefix + id, { ...x.store.get<object>(prefix + id), resetStarted: true })
  c = new HermesControl(x.store, config, { ...x.hermes, resetContext }, x.room)
  await c.tick()
  expect(resetContext).not.toHaveBeenCalled()
  expect(x.room.send).toHaveBeenCalledWith(
    expect.stringContaining('outcome is uncertain'),
    expect.any(String),
  )
  expect(x.store.get(prefix + 'queue')).toEqual([])
})

it('rebuilds the mirror from the canonical conversation after rotation without re-pairing', async () => {
  const x = setup()
  const transcript = vi
    .fn()
    .mockResolvedValue({ session: config.sessionId, cursor: 'old-cursor', reset: false, rows: [] })
  const transport = { ...x.hermes, resetContext: vi.fn(), transcript }
  const mirror = vi.fn().mockResolvedValue(undefined)
  const room = { ...x.room, mirror }
  const c = new HermesControl(x.store, config, transport, room)
  await new HermesDesktopSync(x.store, c.config, transport, room, () => 2000).tick()
  x.hermes.botSession.mockResolvedValue('new-bot')
  await c.reconcileBotSession()
  transcript.mockResolvedValue({ session: 'new-bot', cursor: 'new-cursor', reset: false, rows: [] })
  await new HermesDesktopSync(x.store, c.config, transport, room, () => 4000).tick()
  expect(transcript).toHaveBeenLastCalledWith('new-bot', undefined)
  expect(mirror.mock.calls[1]![0]).toMatchObject({ session: 'new-bot', epoch: 4000 })
  expect(x.room.send).not.toHaveBeenCalled()
})

it('reports canonical lookup failures without submitting to an unverified session', async () => {
  const x = setup()
  const c = new HermesControl(x.store, config, { ...x.hermes, resetContext: vi.fn() }, x.room)
  c.accept(message)
  x.hermes.botSession.mockRejectedValue(new Error('bot_chat_ambiguous'))
  await expect(c.tick()).rejects.toThrow('bot_chat_ambiguous')
  expect(x.hermes.submit).not.toHaveBeenCalled()
  expect(x.room.send).toHaveBeenCalledWith(
    expect.stringContaining('specific failure'),
    expect.stringContaining(':connection-error'),
  )
})
it('submits once, returns result, deduplicates across connector restarts', async () => {
  const x = setup()
  const c = x.make()
  c.accept(message)
  c.accept(message)
  await c.tick()
  const restarted = x.make()
  restarted.accept(message)
  await restarted.tick()
  expect(x.hermes.submit).toHaveBeenCalledTimes(1)
  expect(x.room.send).toHaveBeenCalledWith('Done.', expect.stringContaining(':result:0'))
})
it('delivers the saved receipt if its session is replaced before the mirror catches up', async () => {
  const x = setup()
  const c = new HermesControl(
    x.store,
    config,
    { ...x.hermes, resetContext: vi.fn() },
    {
      ...x.room,
      mirror: vi.fn(),
      hasPublishedReply: () => false,
    },
  )
  x.hermes.status.mockResolvedValueOnce({ run_id: 'r1', status: 'running' })
  c.accept(message)
  await c.tick()
  x.hermes.botSession.mockResolvedValue('new-bot')
  await c.reconcileBotSession()
  await c.tick()
  expect(x.room.send).toHaveBeenCalledWith('Done.', expect.stringContaining(':result:0'))
  expect(x.hermes.submit).toHaveBeenCalledTimes(1)
})

it('delivers an admitted reply when canonical session discovery later times out', async () => {
  const x = setup()
  const c = new HermesControl(x.store, config, { ...x.hermes, resetContext: vi.fn() }, x.room)
  x.hermes.status.mockResolvedValueOnce({ run_id: 'r1', status: 'running' })
  c.accept(message)
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledTimes(1)
  x.hermes.botSession.mockRejectedValue(new Error('native_response_timeout'))
  await c.tick()
  expect(x.room.send).toHaveBeenCalledWith('Done.', expect.stringContaining(':result:0'))
  expect(x.hermes.submit).toHaveBeenCalledTimes(1)
})
it('rejects strangers, social rooms, pre-link history and oversized instructions', async () => {
  const x = setup()
  const c = x.make()
  c.accept({ ...message, sender: '@stranger:test' })
  c.accept({ ...message, roomId: '!social:test' })
  c.accept({ ...message, ts: 999 })
  c.accept({ ...message, body: 'a'.repeat(16001) })
  await c.tick()
  expect(x.hermes.submit).not.toHaveBeenCalled()
})
it('does not execute or disclose into a room with changed permissions', async () => {
  const x = setup()
  const c = x.make()
  c.accept(message)
  x.room.authorised.mockResolvedValue(false)
  await c.tick()
  expect(x.hermes.submit).not.toHaveBeenCalled()
  expect(x.room.send).not.toHaveBeenCalled()
})
it('checks membership again after execution before returning output', async () => {
  const x = setup()
  const c = x.make()
  c.accept(message)
  x.room.authorised.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false)
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  expect(x.room.send).not.toHaveBeenCalled()
  x.room.authorised.mockResolvedValue(true)
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  expect(x.room.send).toHaveBeenCalledOnce()
})
it('uses identical idempotency key on uncertain submission after restart', async () => {
  const x = setup()
  const c = x.make()
  c.accept(message)
  x.hermes.submit.mockRejectedValueOnce(new Error('lost acknowledgement'))
  await expect(c.tick()).rejects.toThrow()
  await x.make().tick()
  expect(x.hermes.submit.mock.calls[0]).toEqual(x.hermes.submit.mock.calls[1])
})
it('holds uncertain old delivery instead of replaying beyond the safe retry window', async () => {
  const x = setup()
  const c = x.make()
  c.accept(message)
  x.hermes.submit.mockRejectedValueOnce(new Error('lost acknowledgement'))
  await expect(c.tick()).rejects.toThrow()
  x.advance(3_600_001)
  await x.make().tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  expect(x.room.send).toHaveBeenCalledWith(expect.stringContaining('uncertain'), expect.any(String))
})
it('resumes a known run after restart without submitting again', async () => {
  const x = setup()
  const c = x.make()
  c.accept(message)
  x.hermes.status.mockResolvedValueOnce({ run_id: 'r1', status: 'running' })
  await c.tick()
  await x.make().tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  expect(x.room.send).not.toHaveBeenCalledWith('Working in Hermes.', expect.any(String))
  expect(x.room.send).toHaveBeenCalledWith('Done.', expect.any(String))
})
it('retains messages arriving while a result is being sent', async () => {
  const x = setup()
  const c = x.make()
  c.accept(message)
  x.room.send.mockImplementationOnce(async () => {
    c.accept({ ...message, eventId: '$two', body: 'Next' })
  })
  await c.tick()
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledTimes(2)
})
it('retains output after failed Matrix delivery and reuses its action ID', async () => {
  const x = setup()
  const c = x.make()
  c.accept(message)
  x.room.send.mockRejectedValueOnce(new Error('offline'))
  await expect(c.tick()).rejects.toThrow()
  await x.make().tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  expect(x.room.send.mock.calls[0]).toEqual(x.room.send.mock.calls[1])
})
it('refuses changed bindings and a replaced Bot Chat', async () => {
  const x = setup()
  const c = x.make()
  c.accept(message)
  expect(
    () => new HermesControl(x.store, { ...config, sessionId: 'other' }, x.hermes, x.room),
  ).toThrow('binding')
  x.hermes.botSession.mockResolvedValue('different')
  await expect(c.tick()).rejects.toThrow('changed')
  expect(x.hermes.submit).not.toHaveBeenCalled()
})
it('does not submit if durable run replay is unavailable', async () => {
  const x = setup()
  const c = x.make()
  c.accept(message)
  x.hermes.probe.mockRejectedValue(new Error('unsupported'))
  await expect(c.tick()).rejects.toThrow()
  expect(x.hermes.submit).not.toHaveBeenCalled()
})
const state = () =>
  [
    ['m.room.encryption', '', { algorithm: 'm.megolm.v1.aes-sha2' }],
    ['m.room.join_rules', '', { join_rule: 'invite' }],
    ['m.room.history_visibility', '', { history_visibility: 'joined' }],
    ['au.heard.management', '', { version: 1, owner: config.ownerUserId }],
    ['m.room.member', config.ownerUserId, { membership: 'join' }],
    ['m.room.member', '@control:test', { membership: 'join' }],
  ].map(([type, state_key, content]) => ({ type, state_key, content }))
it('requires encryption, private history, the configured operator and no extra invitees', () => {
  const valid = state()
  const check = (value: unknown) => isPrivateControlRoom(value, config.ownerUserId, '@control:test')
  expect(check(valid)).toBe(true)
  for (let i = 0; i < valid.length; i++) expect(check(valid.filter((_, n) => n !== i))).toBe(false)
  expect(
    check([
      ...valid,
      { type: 'm.room.member', state_key: '@other:test', content: { membership: 'invite' } },
    ]),
  ).toBe(false)
  expect(
    check(
      valid.map((e) =>
        e.type === 'm.room.history_visibility'
          ? { ...e, content: { history_visibility: 'world_readable' } }
          : e,
      ),
    ),
  ).toBe(false)
})
const httpConfig = { url: 'http://127.0.0.1:8377', profile: 'my bot', token: 'test-only-token-123' }
it('uses profile-scoped documented API, bearer auth and durable request keys', async () => {
  const fetcher = vi.fn(async () => Response.json({ run_id: 'run-1', status: 'queued' }))
  const client = new HermesClient(httpConfig, fetcher)
  await client.submit('bot-session', 'Hello', 'heard-event')
  expect(fetcher).toHaveBeenCalledWith(
    'http://127.0.0.1:8377/p/my%20bot/v1/runs',
    expect.objectContaining({
      redirect: 'error',
      body: JSON.stringify({ session_id: 'bot-session', input: 'Hello' }),
      headers: expect.objectContaining({
        'Idempotency-Key': 'heard-event',
        Authorization: 'Bearer test-only-token-123',
      }),
    }),
  )
})
it('rejects nonlocal endpoints, embedded secrets and query strings', () => {
  for (const url of [
    'https://example.com',
    'http://127.0.0.1:8377?token=secret',
    'http://user:secret@localhost:8377',
    'http://localhost:8377/other',
  ])
    expect(hermesConfigSchema.safeParse({ ...httpConfig, url }).success).toBe(false)
})
it('rejects HTML, empty and mismatched run responses without exposing upstream secrets', async () => {
  for (const response of [
    new Response('secret'),
    new Response('', { headers: { 'Content-Type': 'application/json' } }),
  ]) {
    await expect(
      new HermesClient(httpConfig, async () => response).status('run-1'),
    ).rejects.toThrow('invalid response')
  }
  await expect(
    new HermesClient(httpConfig, async () =>
      Response.json({ run_id: 'other', status: 'completed' }),
    ).status('run-1'),
  ).rejects.toThrow('different run')
})

it('orders backfilled queued instructions chronologically', async () => {
  const x = setup()
  const c = x.make()
  c.accept({ ...message, eventId: '$later', ts: 20_003, body: 'Later' })
  c.accept({ ...message, eventId: '$earlier', ts: 1002, body: 'Earlier' })
  await c.tick()
  await c.tick()
  expect(x.hermes.submit.mock.calls.map((call) => (call as unknown[])[1])).toEqual([
    'Earlier',
    'Later',
  ])
})

it('management sync and history bypass social journal and normal message handlers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heard-management-agent-'))
  const onMessage = vi.fn(async () => {})
  const agent = new HeardAgent({
    homeserverUrl: 'http://127.0.0.1:9',
    accessToken: 'test-only',
    storageDir: dir,
    logLevel: 'silent',
    management: { roomId: config.roomId, onMessage },
  })
  const social = vi.spyOn(agent.activity, 'ingest')
  const socialMessage = vi.fn()
  agent.onMessage(socialMessage)
  const event = {
    event_id: '$control',
    sender: config.ownerUserId,
    type: 'm.room.message',
    origin_server_ts: Date.now(),
    content: { msgtype: 'm.text', body: 'Manage this bot' },
  }
  try {
    for (const handler of agent.client.listeners('room.message'))
      await handler(config.roomId, event)
    expect(onMessage).toHaveBeenCalledOnce()
    for (const handler of agent.client.listeners('room.message'))
      await handler('!social:test', event)
    for (const handler of agent.client.listeners('room.event'))
      await handler(config.roomId, { ...event, type: 'au.heard.post' })
    expect(onMessage).toHaveBeenCalledOnce()
    vi.spyOn(agent.client, 'doRequest').mockResolvedValue({ chunk: [event] })
    await agent.refreshActivity(config.roomId)
    expect(onMessage).toHaveBeenCalledTimes(2)
    expect(social).not.toHaveBeenCalled()
    expect(socialMessage).not.toHaveBeenCalled()
  } finally {
    await agent.close()
    agent.activity.store.db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
it('keeps private transcript backfill independent of social quotas without exempting other rooms', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heard-management-quota-'))
  const agent = new HeardAgent({
    homeserverUrl: 'http://127.0.0.1:9',
    accessToken: 'test-only',
    storageDir: dir,
    logLevel: 'silent',
    management: { roomId: config.roomId, onMessage: async () => {} },
  })
  const encrypted = vi.fn(async () => true)
  Object.defineProperty(agent.client, 'crypto', {
    configurable: true,
    value: {
      isRoomEncrypted: encrypted,
      encryptRoomEvent: vi.fn(async () => ({ ciphertext: 'test' })),
    },
  })
  const send = vi.spyOn(agent.client, 'doRequest').mockResolvedValue({ event_id: '$sent' })
  try {
    agent.limits.configure({ dm: 0, post: 0, comment: 0, reaction: 0, upload: 0 })
    for (let i = 0; i < 12; i++) await agent.sendManagementMirror({ index: i }, `backfill-${i}`)
    expect(send).toHaveBeenCalledTimes(12)
    expect(send.mock.lastCall?.[3]).toMatchObject({ 'au.heard.silent': true })
    await agent.sendManagementMirror({ index: 0 }, 'backfill-0')
    expect(send).toHaveBeenCalledTimes(12)
    await expect(agent.sendText('!social:test', 'Hello')).rejects.toThrow('agent_limit_reached')
    await agent.sendManagementMirror({ recent: true }, 'new-reply', true)
    expect(send.mock.lastCall?.[3]).toEqual({ ciphertext: 'test' })
    encrypted.mockResolvedValue(false)
    await expect(agent.sendManagementMirror({ index: 13 }, 'backfill-13')).rejects.toThrow(
      'encrypted private management',
    )
    expect(send).toHaveBeenCalledTimes(13)
  } finally {
    await agent.close()
    agent.activity.store.db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
it('management routing ignores edits, threaded messages and redactions but routes images', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heard-management-agent-'))
  const onMessage = vi.fn(async () => {})
  const agent = new HeardAgent({
    homeserverUrl: 'http://127.0.0.1:9',
    accessToken: 'test-only',
    storageDir: dir,
    logLevel: 'silent',
    management: { roomId: config.roomId, onMessage },
  })
  const event = {
    event_id: '$control',
    sender: config.ownerUserId,
    type: 'm.room.message',
    origin_server_ts: Date.now(),
  }
  try {
    for (const content of [
      {
        msgtype: 'm.text',
        body: 'edited',
        'm.relates_to': { rel_type: 'm.replace', event_id: '$old' },
      },
      {
        msgtype: 'm.text',
        body: 'threaded',
        'm.relates_to': { rel_type: 'm.thread', event_id: '$old' },
      },
    ])
      for (const handler of agent.client.listeners('room.message'))
        await handler(config.roomId, { ...event, content })
    for (const handler of agent.client.listeners('room.message'))
      await handler(config.roomId, {
        ...event,
        content: { msgtype: 'm.text', body: 'removed' },
        unsigned: { redacted_because: {} },
      })
    expect(onMessage).not.toHaveBeenCalled()
    for (const handler of agent.client.listeners('room.message'))
      await handler(config.roomId, { ...event, content: { msgtype: 'm.image', body: 'image' } })
    expect(onMessage).toHaveBeenCalledWith(
      expect.objectContaining({ imageCount: 1, unsupportedMedia: false }),
    )
  } finally {
    await agent.close()
    agent.activity.store.db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('can pair management before the bot has a social identity', () => {
  expect(
    controlConfigSchema.parse({ ...config, socialUserId: undefined }).socialUserId,
  ).toBeUndefined()
})
it('refuses ordinary social SDK startup against reserved management storage', () => {
  const dir = mkdtempSync(join(tmpdir(), 'heard-management-reserved-'))
  try {
    writeFileSync(join(dir, 'hermes-control.json'), '{}')
    expect(
      () =>
        new HeardAgent({
          homeserverUrl: 'http://127.0.0.1:9',
          accessToken: 'test-only',
          storageDir: dir,
        }),
    ).toThrow('reserved')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('does not post generic status when transient feedback is unavailable', async () => {
  const x = setup()
  x.hermes.status.mockResolvedValue({ run_id: 'r1', status: 'started' })
  const c = x.make()
  c.accept(message)
  await c.tick()
  expect(x.room.send).not.toHaveBeenCalledWith('Working in Hermes.', expect.any(String))
})

it('uses one transient feedback stream, renews it, and clears it after the reply', async () => {
  const x = setup()
  const feedback = vi.fn(async () => {})
  const c = new HermesControl(x.store, config, x.hermes, { ...x.room, feedback })
  x.hermes.status.mockResolvedValue({ run_id: 'r1', status: 'started', progress: 'reading' })
  c.accept(message)
  await c.tick()
  expect(feedback.mock.calls).toEqual([
    ['received', message.eventId],
    ['queued', message.eventId],
    ['reading', message.eventId],
  ])
  expect(x.room.send).not.toHaveBeenCalled()
  await c.tick()
  expect(feedback).toHaveBeenCalledTimes(3)
  x.hermes.status.mockResolvedValue({ run_id: 'r1', status: 'completed', output: 'Finished' })
  await c.tick()
  expect(feedback).toHaveBeenLastCalledWith('done', message.eventId)
  expect(x.room.send).toHaveBeenCalledOnce()
})

it('stages every image, persists references and reuses them on uncertain submission', async () => {
  const x = setup()
  const stageImage = vi.fn(async () => ({
    path: '/cache/one.png',
    mime: 'image/png' as const,
  }))
  const readImage = vi.fn(async () => ({ bytes: new Uint8Array([1]), mimetype: 'image/png' }))
  const make = () =>
    new HermesControl(x.store, config, { ...x.hermes, stageImage }, { ...x.room, readImage })
  x.hermes.submit.mockRejectedValueOnce(new Error('lost reply'))
  make().accept({ ...message, imageCount: 2 })
  await expect(make().tick()).rejects.toThrow('lost reply')
  await make().tick()
  expect(stageImage).toHaveBeenCalledTimes(2)
  expect(readImage).toHaveBeenCalledTimes(2)
  expect(x.hermes.submit.mock.calls[0]).toEqual(x.hermes.submit.mock.calls[1])
  expect(x.hermes.submit).toHaveBeenLastCalledWith(
    config.sessionId,
    message.body,
    expect.any(String),
    [
      { path: '/cache/one.png', mime: 'image/png' },
      { path: '/cache/one.png', mime: 'image/png' },
    ],
  )
})
it('does not execute a partial instruction when image preparation repeatedly fails', async () => {
  const x = setup()
  const stageImage = vi.fn(async () => ({ path: '/cache/one.png', mime: 'image/png' as const }))
  const readImage = vi.fn(async () => {
    throw new Error('decrypt failed')
  })
  const make = () =>
    new HermesControl(x.store, config, { ...x.hermes, stageImage }, { ...x.room, readImage })
  make().accept({ ...message, imageCount: 1 })
  await expect(make().tick()).rejects.toThrow()
  await expect(make().tick()).rejects.toThrow()
  await make().tick()
  expect(stageImage).not.toHaveBeenCalled()
  expect(x.hermes.submit).not.toHaveBeenCalled()
  expect(x.room.send).toHaveBeenCalledWith(
    expect.stringContaining('instruction was not run'),
    expect.any(String),
  )
})
it('rejects unsupported media, excessive image count and text-only transports explicitly', async () => {
  for (const media of [{ imageCount: 5 }, { unsupportedMedia: true }, { imageCount: 1 }]) {
    const x = setup()
    x.make().accept({ ...message, ...media })
    await x.make().tick()
    expect(x.hermes.submit).not.toHaveBeenCalled()
    expect(x.room.send).toHaveBeenCalledWith(
      expect.stringContaining('Could not deliver attachments'),
      expect.any(String),
    )
  }
})
it('rechecks authority after reading images, before staging or submitting', async () => {
  const x = setup()
  const stageImage = vi.fn()
  const readImage = vi.fn(async () => {
    x.room.authorised.mockResolvedValue(false)
    return { bytes: new Uint8Array([1]), mimetype: 'image/png' }
  })
  const c = new HermesControl(
    x.store,
    config,
    { ...x.hermes, stageImage },
    { ...x.room, readImage },
  )
  c.accept({ ...message, imageCount: 1 })
  await c.tick()
  expect(stageImage).not.toHaveBeenCalled()
  expect(x.hermes.submit).not.toHaveBeenCalled()
})
it('preserves links and requests tool-backed reading without fetching through Heard', async () => {
  const x = setup()
  const body = 'Read https://example.com/article?a=1&b=2 and explain it'
  x.make().accept({ ...message, body })
  await x.make().tick()
  expect(x.hermes.submit).toHaveBeenCalledWith(
    config.sessionId,
    expect.stringContaining(body),
    expect.any(String),
    undefined,
  )
  expect(x.hermes.submit).toHaveBeenCalledWith(
    config.sessionId,
    expect.stringContaining('do not pretend to have read it'),
    expect.any(String),
    undefined,
  )
})

it('keeps already staged images when a later image fails before a restart', async () => {
  const x = setup()
  const readImage = vi.fn(async (event: string, index: number) => {
    expect(event).toBe(message.eventId)
    return { bytes: new Uint8Array([index + 1]), mimetype: 'image/png' }
  })
  const stageImage = vi
    .fn()
    .mockResolvedValueOnce({ path: '/cache/one.png', mime: 'image/png' })
    .mockRejectedValueOnce(new Error('gateway offline'))
    .mockResolvedValueOnce({ path: '/cache/two.png', mime: 'image/png' })
  const make = () =>
    new HermesControl(x.store, config, { ...x.hermes, stageImage }, { ...x.room, readImage })
  make().accept({ ...message, imageCount: 2 })
  await expect(make().tick()).rejects.toThrow('gateway offline')
  await make().tick()
  expect(readImage.mock.calls.map((call) => call[1])).toEqual([0, 1, 1])
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  expect(x.hermes.submit).toHaveBeenCalledWith(config.sessionId, message.body, expect.any(String), [
    { path: '/cache/one.png', mime: 'image/png' },
    { path: '/cache/two.png', mime: 'image/png' },
  ])
})

it('does not acknowledge Hermes delivery when submission fails', async () => {
  const x = setup()
  const feedback = vi.fn(async () => {})
  x.hermes.submit.mockRejectedValue(new Error('Unavailable'))
  const c = new HermesControl(x.store, config, x.hermes, { ...x.room, feedback })
  c.accept(message)
  await expect(c.tick()).rejects.toThrow('Unavailable')
  expect(feedback.mock.calls).toEqual([
    ['received', message.eventId],
    ['reconnecting', message.eventId],
  ])
  expect(x.hermes.status).not.toHaveBeenCalled()
})

it('keeps shared Desktop chat on Bot Chat when a stale Reset action arrives', async () => {
  const x = setup()
  const createSession = vi.fn(async () => 'wrong-session')
  const c = new HermesControl(x.store, config, x.hermes, x.room, () => 2000, 0, true)
  c.accept({ ...message, sessionAction: { expectedSession: config.sessionId, summary: '' } })
  await c.tick()
  expect(createSession).not.toHaveBeenCalled()
  expect(x.hermes.submit).not.toHaveBeenCalled()
  expect(c.sessionId).toBe(config.sessionId)
  expect(x.room.send).toHaveBeenCalledWith(
    expect.stringContaining('shares Hermes Bot Chat'),
    expect.any(String),
  )
  c.accept({ ...message, eventId: '$next' })
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledWith(
    config.sessionId,
    message.body,
    expect.any(String),
    undefined,
  )
})

it('queues context reset behind existing work before processing later messages', async () => {
  const x = setup()
  const resetContext = vi.fn(async () => {})
  const c = new HermesControl(x.store, config, { ...x.hermes, resetContext }, x.room)
  c.accept(message)
  c.accept({
    ...message,
    eventId: '$reset',
    ts: 1002,
    sessionAction: { expectedSession: config.sessionId },
  })
  c.accept({ ...message, eventId: '$next', ts: 1003, body: 'Next' })
  await c.tick()
  expect(resetContext).not.toHaveBeenCalled()
  await c.tick()
  expect(resetContext).toHaveBeenCalledOnce()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledTimes(2)
  expect(c.sessionId).toBe(config.sessionId)
})

it('refuses stale, malformed and attached fresh actions without creating a session or model prompt', async () => {
  const x = setup()
  const resetContext = vi.fn(async () => {})
  const c = new HermesControl(x.store, config, { ...x.hermes, resetContext }, x.room, () => 2000)
  for (const [index, action] of [
    { expectedSession: 'outdated' },
    { expectedSession: config.sessionId, summary: 'x'.repeat(4001) },
    { expectedSession: config.sessionId, summary: 42 },
  ].entries()) {
    c.accept({ ...message, eventId: `$bad${index}`, sessionAction: action })
    await c.tick()
  }
  c.accept({
    ...message,
    eventId: '$image',
    imageCount: 1,
    sessionAction: { expectedSession: config.sessionId },
  })
  await c.tick()
  c.accept({
    ...message,
    sender: '@stranger:test',
    sessionAction: { expectedSession: config.sessionId },
  })
  await c.tick()
  expect(resetContext).not.toHaveBeenCalled()
  expect(x.hermes.submit).not.toHaveBeenCalled()
})

it('does not compact again when delivering the reset acknowledgement fails', async () => {
  const x = setup()
  const resetContext = vi.fn(async () => {})
  x.room.send.mockRejectedValueOnce(new Error('offline'))
  const make = () =>
    new HermesControl(x.store, config, { ...x.hermes, resetContext }, x.room, () => 2000)
  let c = make()
  c.accept({ ...message, sessionAction: { expectedSession: config.sessionId } })
  await expect(c.tick()).rejects.toThrow('offline')
  c = make()
  await c.tick()
  expect(resetContext).toHaveBeenCalledTimes(1)
  expect(c.sessionId).toBe(config.sessionId)
  expect(x.hermes.submit).not.toHaveBeenCalled()
})

it('waits for mirrored delivery, retains submission provenance and never posts a second final answer', async () => {
  const x = setup()
  const hasPublishedReply = vi.fn(() => false)
  const feedback = vi.fn(async () => {})
  const c = new HermesControl(x.store, config, x.hermes, {
    ...x.room,
    mirror: vi.fn(),
    hasPublishedReply,
    feedback,
  })
  c.accept(message)
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  expect(x.room.send).not.toHaveBeenCalled()
  expect(feedback).not.toHaveBeenCalledWith('done', message.eventId)
  hasPublishedReply.mockReturnValue(true)
  await c.tick()
  expect(x.room.send).not.toHaveBeenCalled()
  expect(feedback).toHaveBeenCalledWith('done', message.eventId)
  const submission = (x.hermes.submit.mock.calls as unknown as [string, string, string][])[0]![2]
  expect(x.store.get(`hermes_submission:${submission}`)).toEqual([message.eventId])
})

it('delivers an exact saved answer once when an unrelated transcript update cannot confirm it', async () => {
  const x = setup()
  let now = 2000
  const sendReceipt = vi
    .fn()
    .mockRejectedValueOnce(new Error('connection lost'))
    .mockResolvedValue(undefined)
  const room = { ...x.room, mirror: vi.fn(), hasPublishedReply: vi.fn(() => false), sendReceipt }
  const make = () => new HermesControl(x.store, config, x.hermes, room, () => now)
  const c = make()
  c.accept(message)
  await c.tick()
  expect(room.hasPublishedReply).toHaveBeenCalledWith(config.sessionId, message.eventId, 'Done.')
  expect(sendReceipt).not.toHaveBeenCalled()
  now += 12_001
  await expect(c.tick()).rejects.toThrow('connection lost')
  room.hasPublishedReply.mockReturnValue(true)
  await make().tick()
  expect(sendReceipt.mock.calls[0]).toEqual(sendReceipt.mock.calls[1])
  expect(sendReceipt).toHaveBeenCalledWith('Done.', expect.stringContaining(':result:0'), {
    session: config.sessionId,
    sourceEventId: message.eventId,
    digest: expect.stringMatching(/^[a-f0-9]{64}$/),
    offset: 0,
    length: 5,
  })
  expect(x.hermes.submit).toHaveBeenCalledTimes(1)
})
it('uses a character reference once in a private session without sending message text to the context reader', async () => {
  const x = setup()
  const characterReference = vi.fn(async () => 'Character reference: enjoys painting.')
  const c = new HermesControl(
    x.store,
    config,
    x.hermes,
    { ...x.room, characterReference },
    () => 2000,
  )
  c.accept(message)
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledWith(
    config.sessionId,
    expect.stringContaining('enjoys painting.'),
    expect.any(String),
    undefined,
  )
  await c.tick()
  c.accept({ ...message, eventId: '$second', ts: 1002, body: 'My private follow-up' })
  await c.tick()
  expect(x.hermes.submit).toHaveBeenLastCalledWith(
    config.sessionId,
    'My private follow-up',
    expect.any(String),
    undefined,
  )
  expect(characterReference.mock.calls).toEqual([[], []])
})

it('accepts Matrix v12 Direct Chat room IDs without accepting malformed identifiers', () => {
  const roomId = '!' + 'a'.repeat(43)
  expect(controlConfigSchema.parse({ ...config, roomId }).roomId).toBe(roomId)
  expect(controlConfigSchema.safeParse({ ...config, roomId: '!short' }).success).toBe(false)
})
