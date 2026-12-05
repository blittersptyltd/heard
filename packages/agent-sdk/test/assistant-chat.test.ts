import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { LocalStore } from '../src/local-store.js'
import { AssistantChat } from '../src/assistant-chat.js'
import type { HeardAgent } from '../src/agent.js'

// The optional character integration is unrelated to routine delivery.
vi.mock('../src/liven-context.js', () => ({ taskCharacterContext: async () => '' }))
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((f) => f()))
const owner = '@brad:test',
  bot = '@agent.brad.writer:test',
  room = '!private:test',
  channel = '!control:test'
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-assistant-chat-'))
  const store = new LocalStore(join(dir, 'state.sqlite'))
  cleanups.push(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  let now = 1000
  let ready = true
  let extra = false,
    encrypted = true,
    redacted = false,
    joined = true
  const state = (id = room) => [
    {
      type: 'm.room.encryption',
      state_key: '',
      content: { algorithm: encrypted ? 'm.megolm.v1.aes-sha2' : 'none' },
    },
    { type: 'm.room.join_rules', state_key: '', content: { join_rule: 'invite' } },
    { type: 'm.room.history_visibility', state_key: '', content: { history_visibility: 'joined' } },
    {
      type: 'au.heard.management',
      state_key: '',
      sender: bot,
      content: { version: 1, owner, assistant: bot, binding: 'local-binding' },
    },
    { type: 'm.room.member', state_key: bot, content: { membership: 'join' } },
    { type: 'm.room.member', state_key: owner, content: { membership: joined ? 'join' : 'leave' } },
    {
      type: 'au.heard.management.channel',
      state_key: '',
      sender: bot,
      content:
        id === room ? { version: 1, roomId: channel } : { version: 1, owner, conversationId: room },
    },
    ...(extra
      ? [{ type: 'm.room.member', state_key: '@other:test', content: { membership: 'invite' } }]
      : []),
  ]
  const client = {
    getRoomState: vi.fn(async (id: string) => state(id)),
    getRawEvent: vi.fn(async (_room: string, event: string) => ({
      event_id: event,
      type: encrypted ? 'm.room.encrypted' : 'm.room.message',
      sender: owner,
      ...(redacted ? { unsigned: { redacted_because: {} } } : {}),
    })),
    getJoinedRooms: vi.fn(async () => [room]),
    getUserProfile: vi.fn(async () => ({ displayname: 'Writer' })),
    createRoom: vi.fn(async () => room),
    sendEvent: vi.fn(async () => '$control'),
    sendReadReceipt: vi.fn(async () => {}),
    crypto: { isRoomEncrypted: async () => true },
  }
  const agent = {
    activity: { store },
    userId: bot,
    accessToken: 'assistant-token',
    client,
    markDmReceived: vi.fn(async () => {}),
    sendText: vi.fn(async () => '$reply'),
  } as unknown as HeardAgent
  store.set('assistant_chat', { id: 'local-binding', owner, bot, activatedAt: now, roomId: room })
  const wake = vi.fn(async () => {})
  const fetcher = vi.fn(
    async () => new Response(JSON.stringify({ agentUserId: bot, ownerUserId: owner })),
  )
  const make = () =>
    new AssistantChat(agent, wake, {
      appUrl: 'https://heard.test',
      ready: () => ready,
      now: () => now,
      fetch: fetcher,
    })
  const message = (id = '$one') => ({
    event_id: id,
    sender: owner,
    type: 'm.room.message',
    origin_server_ts: now,
    content: { msgtype: 'm.text', body: 'Draft a post for me' },
  })
  return {
    make,
    store,
    agent,
    client,
    wake,
    fetcher,
    message,
    setReady: (value: boolean) => {
      ready = value
    },
    advance: (ms: number) => {
      now += ms
    },
    extra: () => {
      extra = true
    },
    leave: () => {
      joined = false
    },
    plaintext: () => {
      encrypted = false
    },
    redact: () => {
      redacted = true
    },
  }
}
async function claim(s: ReturnType<typeof setup>, chat: AssistantChat) {
  await chat.observe(room, s.message())
  await chat.tick()
  const [id, token] = s.wake.mock.calls[0] as unknown as [string, string]
  const result = await chat.claim(id, token)
  if (result.status !== 'claimed' || !('leaseToken' in result)) throw new Error('Expected claimed')
  return { id, token, lease: result.leaseToken!, result }
}
it('resumes the existing assistant binding without creating an account or room', async () => {
  const s = setup(),
    chat = s.make()
  expect(await chat.enable()).toMatchObject({ enabled: true, roomId: room })
  expect(s.fetcher).toHaveBeenCalledWith(
    'https://heard.test/api/agents/me/access',
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer assistant-token' }),
    }),
  )
  expect(s.client.createRoom).not.toHaveBeenCalled()
})
it('only accepts encrypted direct owner messages in the bound room after activation', async () => {
  const s = setup(),
    chat = s.make()
  await chat.observe('!social:test', s.message())
  await chat.observe(room, { ...s.message(), sender: '@other:test' })
  await chat.observe(room, { ...s.message(), origin_server_ts: 999 })
  await chat.observe(room, {
    ...s.message(),
    content: { ...s.message().content, 'm.relates_to': { rel_type: 'm.replace' } },
  })
  await chat.tick()
  expect(s.wake).not.toHaveBeenCalled()
  s.plaintext()
  await chat.observe(room, s.message())
  expect(s.store.get('assistant_chat_queue')).toBeUndefined()
})
it('rejects wrong capabilities, concurrent claims, extra members and revoked room access', async () => {
  const s = setup(),
    chat = s.make()
  const { id, token, lease } = await claim(s, chat)
  await expect(chat.claim(id, 'wrong')).rejects.toThrow('unavailable')
  expect(await chat.claim(id, token)).toEqual({ status: 'busy' })
  s.extra()
  const write = vi.fn(async () => ({ posted: true }))
  await expect(chat.action(id, lease, 'post', 'post_as_me', {}, write)).rejects.toThrow(
    'unavailable',
  )
  await expect(chat.complete(id, lease, 'Done')).rejects.toThrow('unavailable')
  expect(write).not.toHaveBeenCalled()
})
it('deduplicates accepted messages and writes, preserves queues across restart and sends a single final reply', async () => {
  const s = setup(),
    chat = s.make()
  const { id, lease, result } = await claim(s, chat)
  expect(result).toMatchObject({
    type: 'assistant_private_chat',
    body: 'Draft a post for me',
    roomId: room,
  })
  await chat.observe(room, s.message())
  expect(s.store.get<string[]>('assistant_chat_queue')).toEqual([id])
  const write = vi.fn(async () => ({ posted: true }))
  await chat.action(id, lease, 'post-1', 'post_as_me', { text: 'Approved' }, write)
  await chat.action(id, lease, 'post-1', 'post_as_me', { text: 'Approved' }, write)
  expect(write).toHaveBeenCalledTimes(1)
  await expect(
    chat.action(id, lease, 'post-1', 'post_as_me', { text: 'Different' }, write),
  ).rejects.toThrow('different')
  await chat.complete(id, lease, 'Posted your approved draft.')
  const restarted = s.make()
  await restarted.tick()
  await restarted.tick()
  expect(s.agent.sendText).toHaveBeenCalledTimes(1)
  expect(s.agent.sendText).toHaveBeenCalledWith(
    room,
    'Posted your approved draft.',
    `${id}:reply:0`,
  )
  await expect(restarted.action(id, lease, 'again', 'post_as_me', {}, write)).rejects.toThrow()
})
it('holds expired execution instead of replaying it and can settle it only from native setup', async () => {
  const s = setup(),
    chat = s.make()
  const { id, lease } = await claim(s, chat)
  s.advance(11 * 60_000)
  await chat.tick()
  expect(s.wake).toHaveBeenCalledTimes(1)
  await expect(chat.complete(id, lease, 'Late reply')).rejects.toThrow('expired')
  expect(chat.resolveHeld()).toMatchObject({ settled: true })
  await chat.tick()
  expect(s.store.get('assistant_chat_queue')).toEqual([])
})
it('does not repeat a write after an uncertain response, and disable immediately invalidates leases', async () => {
  const s = setup(),
    chat = s.make()
  const { id, lease } = await claim(s, chat)
  const write = vi.fn(async () => {
    throw new Error('lost response')
  })
  await expect(chat.action(id, lease, 'post', 'post_as_me', {}, write)).rejects.toThrow('lost')
  await expect(chat.action(id, lease, 'post', 'post_as_me', {}, write)).rejects.toThrow('uncertain')
  expect(write).toHaveBeenCalledTimes(1)
  chat.disable()
  await expect(chat.complete(id, lease, 'Done')).rejects.toThrow('unavailable')
})
it('retries webhook delivery without losing the pending message', async () => {
  const s = setup(),
    chat = s.make()
  s.wake.mockRejectedValueOnce(new Error('unavailable'))
  await chat.observe(room, s.message())
  await expect(chat.tick()).rejects.toThrow('unavailable')
  s.advance(60_000)
  await chat.tick()
  expect(s.wake).toHaveBeenCalledTimes(2)
  expect(s.wake.mock.calls[0]).toEqual(s.wake.mock.calls[1])
})

it('creates an encrypted invitation on the same account and recovers an uncertain create without duplicating it', async () => {
  const s = setup()
  s.store.set('assistant_chat', null)
  s.client.getJoinedRooms.mockResolvedValue([])
  const chat = s.make()
  expect(await chat.enable()).toMatchObject({ roomId: room, enabled: true })
  expect(s.client.createRoom).toHaveBeenCalledWith(
    expect.objectContaining({
      invite: [owner],
      visibility: 'private',
      is_direct: true,
      initial_state: expect.arrayContaining([
        expect.objectContaining({
          type: 'm.room.encryption',
          content: { algorithm: 'm.megolm.v1.aes-sha2' },
        }),
        expect.objectContaining({
          type: 'au.heard.management',
          content: expect.objectContaining({ owner, assistant: bot }),
        }),
      ]),
      power_level_content_override: expect.objectContaining({
        users: { [bot]: 100, [owner]: 0 },
        invite: 100,
      }),
    }),
  )
  await chat.enable()
  expect(s.client.createRoom).toHaveBeenCalledTimes(1)
  s.store.set('assistant_chat', {
    id: 'local-binding',
    owner,
    bot,
    activatedAt: 1000,
    creating: true,
  })
  await expect(chat.enable()).rejects.toThrow('uncertain')
  s.client.getJoinedRooms.mockResolvedValue([room])
  expect(await chat.enable()).toMatchObject({ roomId: room })
  expect(s.client.createRoom).toHaveBeenCalledTimes(1)
})

it('refuses a removed instruction and invalidates old leases across disabling and re-enabling', async () => {
  const s = setup(),
    chat = s.make()
  const { id, lease } = await claim(s, chat)
  chat.disable()
  await chat.enable()
  await expect(chat.action(id, lease, 'post', 'post_as_me', {}, async () => true)).rejects.toThrow()
  const other = setup(),
    active = other.make()
  const task = await claim(other, active)
  other.redact()
  await expect(
    active.action(task.id, task.lease, 'post', 'post_as_me', {}, async () => true),
  ).rejects.toThrow('no longer available')
})

it('recovers completed heads from older journals and advances the next turn once', async () => {
  const s = setup(),
    chat = s.make()
  const { id, lease } = await claim(s, chat)
  await chat.complete(id, lease, 'First reply')
  await chat.tick()
  await chat.observe(room, s.message('$two'))
  const queued = s.store.get<string[]>('assistant_chat_queue')!
  s.store.set('assistant_chat_queue', [id, ...queued])
  const restarted = s.make()
  await restarted.tick()
  await restarted.tick()
  expect(s.store.get('assistant_chat_queue')).toEqual(queued)
  expect(s.wake).toHaveBeenCalledTimes(2)
  expect(s.agent.sendText).toHaveBeenCalledTimes(1)
})
it('rolls back completion if dequeue fails and reuses the encrypted send transaction after restart', async () => {
  const s = setup(),
    chat = s.make()
  const { id, lease } = await claim(s, chat)
  await chat.complete(id, lease, 'Recorded')
  await chat.observe(room, s.message('$two'))
  s.store.db.exec(`CREATE TRIGGER interrupted BEFORE INSERT ON local_state
    WHEN NEW.key = 'assistant_chat_queue' BEGIN SELECT RAISE(ABORT, 'interrupted'); END`)
  await expect(chat.tick()).rejects.toThrow('interrupted')
  expect(s.store.get('assistant_chat_job:' + id)).toMatchObject({ state: 'replying' })
  s.store.db.exec('DROP TRIGGER interrupted')
  const restarted = s.make()
  await restarted.tick()
  await restarted.tick()
  expect(vi.mocked(s.agent.sendText).mock.calls).toEqual([
    [room, 'Recorded', id + ':reply:0'],
    [room, 'Recorded', id + ':reply:0'],
  ])
  expect(s.wake).toHaveBeenCalledTimes(2)
})
it('delivers a saved reply while the routine is offline and defers the next wake', async () => {
  const s = setup(),
    chat = s.make()
  const { id, lease } = await claim(s, chat)
  await chat.complete(id, lease, 'Saved before shutdown')
  await chat.observe(room, s.message('$two'))
  s.setReady(false)
  const restarted = s.make()
  await restarted.tick()
  await restarted.tick()
  expect(s.agent.sendText).toHaveBeenCalledWith(room, 'Saved before shutdown', id + ':reply:0')
  expect(s.wake).toHaveBeenCalledTimes(1)
  s.setReady(true)
  await restarted.tick()
  expect(s.store.get('assistant_chat_job:' + id)).toMatchObject({
    receivedAt: 1000,
    admittedAt: 1000,
    resultAt: 1000,
    sentAt: 1000,
    body: '',
  })
  expect(s.wake).toHaveBeenCalledTimes(2)
})
it('withholds a saved result when the owner leaves while the routine is offline', async () => {
  const s = setup(),
    chat = s.make()
  const { id, lease } = await claim(s, chat)
  await chat.complete(id, lease, 'Private')
  s.setReady(false)
  s.leave()
  await chat.tick()
  expect(s.agent.sendText).not.toHaveBeenCalled()
  expect(s.store.get('assistant_chat_queue')).toEqual([id])
})
