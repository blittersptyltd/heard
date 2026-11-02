import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { HeardAgent } from '../src/agent.js'
import { LocalStore } from '../src/local-store.js'
import { HermesControl, controlConfigSchema } from '../src/hermes-control.js'
import { HermesClient, hermesConfigSchema } from '../src/hermes-client.js'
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
  x.room.authorised.mockResolvedValueOnce(true).mockResolvedValue(false)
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
  expect(x.room.send).toHaveBeenCalledWith('Working in Hermes.', expect.any(String))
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
  c.accept({ ...message, eventId: '$later', ts: 1003, body: 'Later' })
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
    origin_server_ts: 1001,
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
it('management routing ignores edits, threaded messages, redactions and non-text media', async () => {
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
    origin_server_ts: 1001,
  }
  try {
    for (const content of [
      { msgtype: 'm.image', body: 'image' },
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

it('maps started to working rather than queued', async () => {
  const x = setup()
  x.hermes.status.mockResolvedValue({ run_id: 'r1', status: 'started' })
  const c = x.make()
  c.accept(message)
  await c.tick()
  expect(x.room.send).toHaveBeenCalledWith('Working in Hermes.', expect.any(String))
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
    ['reading', message.eventId],
  ])
  expect(x.room.send).not.toHaveBeenCalled()
  await c.tick()
  expect(feedback).toHaveBeenCalledTimes(2)
  x.hermes.status.mockResolvedValue({ run_id: 'r1', status: 'completed', output: 'Finished' })
  await c.tick()
  expect(feedback).toHaveBeenLastCalledWith('done', message.eventId)
  expect(x.room.send).toHaveBeenCalledOnce()
})
