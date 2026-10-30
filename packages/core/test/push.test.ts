import { createServer } from 'node:http'
import { once } from 'node:events'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  createClient,
  EventType,
  MatrixEvent,
  Method,
  MsgType,
  RelationType,
  PushRuleActionName,
  PushRuleKind,
  Room,
  type IPushRule,
  type IPushRules,
  type IPusher,
} from 'matrix-js-sdk'
import { PushProcessor } from 'matrix-js-sdk/lib/pushprocessor.js'
import {
  HeardClient,
  GROUP_CHAT_CREATE_KEY,
  HEARD_GROUP_EVENT_TYPE,
  HEARD_POST_EVENT_TYPE,
  MEGOLM_ALGORITHM,
  PUSH_CONTEXT_TWEAK,
  comment,
  createPost,
  disablePush,
  enablePush,
  pushKeys,
  react,
  syncPushRules,
  waitForRoom,
  type PushContext,
} from '../src/index.js'

const ME = '@alice:localhost'
const OTHER = '@bob:localhost'
const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

function fixture() {
  const client = createClient({ baseUrl: HOMESERVER_URL, userId: ME })
  const rooms: Room[] = []
  let serverRules: IPushRules = { global: { override: [] } }
  const getPushers = vi.spyOn(client, 'getPushers').mockResolvedValue({ pushers: [] })
  const setPusher = vi.spyOn(client, 'setPusher').mockResolvedValue({})
  vi.spyOn(client, 'getRooms').mockImplementation(() => rooms)
  vi.spyOn(client, 'getRoom').mockImplementation((id) => rooms.find((r) => r.roomId === id) ?? null)
  const read = vi.spyOn(client, 'getPushRules').mockImplementation(async () => {
    client.pushRules = structuredClone(serverRules)
    return structuredClone(serverRules)
  })
  const write = vi
    .spyOn(client.http, 'authedRequest')
    .mockImplementation(async (method, path, query, body) => {
      const parts = path.split('/')
      const id = decodeURIComponent(parts[4]!)
      const rules = serverRules.global.override!
      const index = rules.findIndex((r) => r.rule_id === id)
      if (method === Method.Delete) {
        rules.splice(index, 1)
      } else if (parts[5]) {
        Object.assign(rules[index]!, body)
      } else {
        const rule = {
          ...structuredClone(body as object),
          rule_id: id,
          default: false,
          enabled: true,
        } as IPushRule
        if (index >= 0) rules.splice(index, 1)
        const anchor = rules.findIndex((r) => r.rule_id === (query?.before ?? query?.after))
        rules.splice(anchor < 0 ? 0 : anchor + (query?.before ? 0 : 1), 0, rule)
      }
      return {}
    })
  const addRoom = (kind: 'dm' | 'profile' | 'shared', owner = ME, id = `!${kind}:localhost`) => {
    const room = new Room(id, client, ME)
    room.updateMyMembership('join')
    room.currentState.setStateEvents([
      new MatrixEvent({
        room_id: id,
        type: HEARD_GROUP_EVENT_TYPE,
        state_key: '',
        sender: owner,
        content: { kind, version: 1 },
      }),
      new MatrixEvent({
        room_id: id,
        type: EventType.RoomCreate,
        state_key: '',
        sender: owner,
        content: { creator: owner },
      }),
      new MatrixEvent({
        room_id: id,
        type: EventType.RoomPowerLevels,
        state_key: '',
        content: { users: { [owner]: 100 } },
      }),
      ...[ME, OTHER].map(
        (user) =>
          new MatrixEvent({
            room_id: id,
            type: EventType.RoomMember,
            state_key: user,
            sender: user,
            content: { membership: 'join', displayname: user === OTHER ? 'Bob' : 'Alice' },
          }),
      ),
    ])
    rooms.push(room)
    return room
  }
  const addEvent = (
    room: Room,
    id: string,
    type: string,
    sender = ME,
    content: Record<string, unknown> = {},
  ) => {
    const event = new MatrixEvent({
      event_id: id,
      room_id: room.roomId,
      type,
      sender,
      origin_server_ts: Date.now(),
      content,
    })
    room.addLiveEvents([event], { addToState: false })
    return event
  }
  const context = (
    room: Room,
    type: string,
    content: Record<string, unknown> = {},
    sender = OTHER,
  ) => {
    client.pushRules = structuredClone(serverRules)
    const actions = new PushProcessor(client).actionsForEvent(
      new MatrixEvent({
        event_id: '$incoming',
        room_id: room.roomId,
        type,
        sender,
        content,
      }),
    )
    return {
      notify: actions.notify,
      context: (actions.tweaks as Record<string, unknown> | undefined)?.[PUSH_CONTEXT_TWEAK] as
        PushContext | undefined,
    }
  }
  return {
    client,
    rooms,
    read,
    write,
    addRoom,
    addEvent,
    context,
    rules: () => serverRules.global.override!,
    replaceRules: (rules: IPushRules) => {
      serverRules = rules
    },
    getPushers,
    setPusher,
  }
}

const relation = (rel_type: string, event_id: string, key?: string) => ({
  'm.relates_to': { rel_type, event_id, ...(key ? { key } : {}) },
})

describe('push classification', () => {
  it('classifies only joined Heard DMs and leaves edits, threads and reactions unclassified but notifying', async () => {
    const f = fixture()
    const room = f.addRoom('dm', ME, '!room/&:localhost')
    const group = f.addRoom('shared')
    const left = f.addRoom('dm', ME, '!left:localhost')
    left.updateMyMembership('leave')
    await syncPushRules(f.client)
    for (const type of ['m.room.encrypted', 'm.room.message']) {
      expect(f.context(room, type, { body: 'PRIVATE MESSAGE' })).toEqual({
        notify: true,
        context: { kind: 'dm', title: 'Bob', href: `/dm/${encodeURIComponent(room.roomId)}` },
      })
      for (const rel of ['m.replace', 'm.thread', 'm.annotation']) {
        expect(f.context(room, type, relation(rel, '$target', '❤️'))).toEqual({
          notify: true,
          context: undefined,
        })
      }
      expect(f.context(room, type, { 'm.relates_to': { rel_type: 'au.heard.feedback' } })).toEqual({
        notify: true,
        context: undefined,
      })
      expect(f.context(group, type).context).toBeUndefined()
      expect(f.context(left, type).context).toBeUndefined()
    }
    expect(f.context(room, 'm.reaction', relation('m.annotation', '$target', '❤️'))).toEqual({
      notify: true,
      context: undefined,
    })
    expect(f.context(room, 'm.room.member').context).toBeUndefined()
    expect(JSON.stringify(f.rules())).not.toContain('PRIVATE MESSAGE')
    expect(JSON.stringify(f.rules())).not.toContain('dont_notify')
  })

  it('notifies Messages group chat messages like DMs, titled with the group name', async () => {
    const f = fixture()
    const chat = f.addRoom('shared', ME, '!chat:localhost')
    chat.currentState.setStateEvents([
      new MatrixEvent({
        room_id: chat.roomId,
        type: EventType.RoomCreate,
        state_key: '',
        sender: ME,
        content: { creator: ME, [GROUP_CHAT_CREATE_KEY]: true },
      }),
      new MatrixEvent({
        room_id: chat.roomId,
        type: EventType.RoomName,
        state_key: '',
        sender: ME,
        content: { name: 'Weekend' },
      }),
    ])
    chat.recalculate()
    // My own chat message is not a post, so no comment or like rules appear for it.
    f.addEvent(chat, '$mine', 'm.room.message', ME, { msgtype: MsgType.Text, body: 'hi' })
    await syncPushRules(f.client)
    for (const type of ['m.room.encrypted', 'm.room.message'])
      expect(f.context(chat, type, { body: 'PRIVATE' })).toEqual({
        notify: true,
        context: { kind: 'dm', title: 'Weekend', href: `/dm/${encodeURIComponent(chat.roomId)}` },
      })
    expect(JSON.stringify(f.rules())).not.toContain('comment')
  })

  it('matches comments and heart likes only on owned posts/comments and links to the root', async () => {
    const f = fixture()
    const own = f.addRoom('profile')
    const shared = f.addRoom('shared')
    const others = f.addRoom('profile', OTHER, '!others:localhost')
    for (const room of [own, shared, others]) {
      const author = room === others ? OTHER : ME
      f.addEvent(room, '$post/?&', HEARD_POST_EVENT_TYPE, author, {
        body: 'PRIVATE POST',
        version: 1,
      })
      f.addEvent(room, '$mine', 'm.room.message', ME, {
        body: 'PRIVATE COMMENT',
        msgtype: 'm.text',
        ...relation('m.thread', '$post/?&'),
      })
      f.addEvent(room, '$theirs', 'm.room.message', OTHER, {
        body: 'their comment',
        msgtype: 'm.text',
        ...relation('m.thread', '$post/?&'),
      })
    }
    f.addEvent(shared, '$other-post', HEARD_POST_EVENT_TYPE, OTHER, { body: 'not mine' })
    await syncPushRules(f.client)
    for (const room of [own, shared, others]) {
      const href = `${room === shared ? `/g/${encodeURIComponent(room.roomId)}` : `/u/${encodeURIComponent(room === others ? 'bob' : 'alice')}`}?post=${encodeURIComponent('$post/?&')}`
      for (const type of ['m.room.message', 'm.room.encrypted']) {
        expect(f.context(room, type, relation('m.thread', '$post/?&')).context).toEqual(
          room === others ? undefined : { kind: 'comment', href, title: 'New comment' },
        )
        expect(f.context(room, type, relation('m.replace', '$post/?&')).context).toBeUndefined()
        expect(f.context(room, type, relation('m.thread', '$mine')).context).toBeUndefined()
      }
      expect(
        f.context(room, 'm.reaction', relation('m.annotation', '$mine', '❤️')).context,
      ).toEqual({ kind: 'like', href, title: 'New like', focusEventId: '$mine' })
      expect(
        f.context(room, 'm.reaction', relation('m.annotation', '$post/?&', '❤️')).context,
      ).toEqual(room === others ? undefined : { kind: 'like', href, title: 'New like' })
      for (const key of ['👍', '❤', '❤️*'])
        expect(
          f.context(room, 'm.reaction', relation('m.annotation', '$mine', key)).context,
        ).toBeUndefined()
      expect(
        f.context(room, 'm.reaction', relation('m.annotation', '$theirs', '❤️')).context,
      ).toBeUndefined()
      expect(
        f.context(room, 'm.room.message', relation('m.annotation', '$mine', '❤️')).context,
      ).toBeUndefined()
    }
    expect(
      f.context(shared, 'm.room.message', relation('m.thread', '$other-post')).context,
    ).toBeUndefined()
    expect(JSON.stringify(f.rules())).not.toContain('PRIVATE')
  })

  it('diffs updates, adds newly joined DMs, updates titles, retains unloaded history and removes departed rooms', async () => {
    const f = fixture()
    const room = f.addRoom('shared')
    f.addEvent(room, '$old', HEARD_POST_EVENT_TYPE, ME, { body: 'old post' })
    await syncPushRules(f.client)
    const original = structuredClone(f.rules())
    f.write.mockClear()
    await Promise.all(Array.from({ length: 30 }, () => syncPushRules(f.client)))
    expect(f.write).not.toHaveBeenCalled()
    expect(f.read).toHaveBeenCalledTimes(1)
    vi.spyOn(room.getLiveTimeline(), 'getEvents').mockReturnValue([])
    await syncPushRules(f.client)
    expect(f.rules()).toEqual(original)
    const dm = f.addRoom('dm')
    await syncPushRules(f.client)
    expect(f.context(dm, 'm.room.encrypted').context?.kind).toBe('dm')
    f.write.mockClear()
    room.updateMyMembership('leave')
    await syncPushRules(f.client)
    expect(f.write.mock.calls.every(([method]) => method === Method.Delete)).toBe(true)
    expect(
      f.rules().filter((r) => JSON.stringify(r).includes(encodeURIComponent(room.roomId))),
    ).toHaveLength(0)
    dm.currentState.setStateEvents([
      new MatrixEvent({
        room_id: dm.roomId,
        type: EventType.RoomMember,
        state_key: OTHER,
        sender: OTHER,
        content: { membership: 'join', displayname: 'Robert' },
      }),
    ])
    f.write.mockClear()
    await syncPushRules(f.client)
    expect(f.write).toHaveBeenCalledTimes(2)
    expect(f.write.mock.calls.every(([, path]) => path.endsWith('/actions'))).toBe(true)
    expect(f.context(dm, 'm.room.encrypted').context?.title).toBe('Robert')
  })

  it('retains server rules across a fresh client and retries failed writes without duplicating successes', async () => {
    const f = fixture()
    const room = f.addRoom('shared')
    f.addEvent(room, '$historic', HEARD_POST_EVENT_TYPE, ME, { body: 'post' })
    await syncPushRules(f.client)
    const fresh = fixture()
    fresh.addRoom('shared')
    fresh.replaceRules({ global: { override: structuredClone(f.rules()) } })
    await syncPushRules(fresh.client)
    expect(fresh.write).not.toHaveBeenCalled()
    const dm = fresh.addRoom('dm')
    fresh.write.mockRejectedValueOnce(new Error('temporary outage'))
    await expect(syncPushRules(fresh.client)).rejects.toThrow('temporary outage')
    await syncPushRules(fresh.client)
    expect(fresh.context(dm, 'm.room.encrypted').context?.kind).toBe('dm')
    expect(fresh.rules().filter((rule) => rule.rule_id.includes('historic'))).toHaveLength(3)
    fresh.write.mockClear()
    await syncPushRules(fresh.client)
    expect(fresh.write).not.toHaveBeenCalled()
  })

  it('keeps self/blocked senders unclassified and restores classification after unblocking', async () => {
    const f = fixture()
    const room = f.addRoom('dm')
    const ignored = vi.spyOn(f.client, 'getIgnoredUsers').mockReturnValue([OTHER])
    await syncPushRules(f.client)
    expect(f.context(room, 'm.room.message', {}, ME).context).toBeUndefined()
    expect(f.context(room, 'm.room.encrypted')).toEqual({ notify: true, context: undefined })
    ignored.mockReturnValue([])
    await syncPushRules(f.client)
    expect(f.context(room, 'm.room.encrypted').context?.kind).toBe('dm')
  })

  it('repairs precedence ahead of an agent catch-all without modifying user suppression or agent actions', async () => {
    const f = fixture()
    const dm = f.addRoom('dm')
    await syncPushRules(f.client)
    const agent: IPushRule = {
      rule_id: 'au.heard.agent.events',
      default: false,
      enabled: true,
      conditions: [],
      actions: [PushRuleActionName.Notify],
    }
    const suppression: IPushRule = {
      rule_id: '.m.rule.master',
      default: true,
      enabled: false,
      conditions: [],
      actions: [PushRuleActionName.DontNotify],
    }
    f.rules().unshift(suppression, agent)
    vi.spyOn(f.client, 'getAccountData').mockReturnValue(
      new MatrixEvent({ type: EventType.PushRules, content: {} }),
    )
    await syncPushRules(f.client)
    expect(f.context(dm, 'm.room.encrypted').context?.kind).toBe('dm')
    expect(f.rules().find((rule) => rule.rule_id === agent.rule_id)).toEqual(agent)
    expect(f.rules().find((rule) => rule.rule_id === suppression.rule_id)).toEqual(suppression)
    expect(f.context(dm, 'm.room.message', relation('m.replace', '$message'))).toEqual({
      notify: true,
      context: undefined,
    })
    f.write.mockClear()
    await syncPushRules(f.client)
    expect(f.write).not.toHaveBeenCalled()
  })

  it('does not rewrite JSON reordered by the server, or re-enable explicitly disabled generated rules', async () => {
    const f = fixture()
    f.addRoom('dm')
    await syncPushRules(f.client)
    const rules = JSON.parse(
      JSON.stringify(f.rules(), (_key, value: unknown) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).reverse())
          : value,
      ),
    ) as IPushRule[]
    rules.find((rule) => rule.rule_id.includes('.dm.'))!.enabled = false
    const fresh = fixture()
    fresh.addRoom('dm')
    fresh.replaceRules({ global: { override: rules } })
    await syncPushRules(fresh.client)
    expect(fresh.write).not.toHaveBeenCalled()
  })

  it('processes a new room arriving during an in-flight update', async () => {
    const f = fixture()
    const original = f.write.getMockImplementation()!
    let room: Room | undefined
    let queued: Promise<void> | undefined
    f.write.mockImplementationOnce(async (...args) => {
      room = f.addRoom('dm')
      queued = syncPushRules(f.client)
      return original(...args)
    })
    await syncPushRules(f.client)
    await queued
    expect(f.context(room!, 'm.room.encrypted').context?.kind).toBe('dm')
  })

  it('migrates only browser event_id_only pushers once, preserving settings and retrying failures', async () => {
    const f = fixture()
    const browser: IPusher = {
      app_id: 'au.heard.web',
      kind: 'http',
      pushkey: 'browser',
      app_display_name: 'heard',
      device_display_name: 'Phone',
      lang: 'en-AU',
      profile_tag: 'personal',
      enabled: false,
      data: {
        url: 'https://heard.example/_matrix/push/v1/notify',
        format: 'event_id_only',
        brand: 'heard',
      },
    }
    const agent: IPusher = { ...browser, app_id: 'au.heard.agent', pushkey: 'agent' }
    const current: IPusher = {
      ...browser,
      pushkey: 'already-standard',
      data: { url: browser.data.url },
    }
    f.getPushers.mockResolvedValue({ pushers: [browser, agent, current] })
    f.setPusher.mockRejectedValueOnce(new Error('offline'))
    await expect(syncPushRules(f.client)).rejects.toThrow('offline')
    await syncPushRules(f.client)
    expect(f.setPusher).toHaveBeenLastCalledWith({
      ...browser,
      data: { url: browser.data.url, brand: 'heard' },
      append: true,
      'org.matrix.msc3881.enabled': undefined,
    })
    expect(f.setPusher).toHaveBeenCalledTimes(2)
    f.getPushers.mockClear()
    f.setPusher.mockClear()
    await syncPushRules(f.client)
    expect(f.getPushers).not.toHaveBeenCalled()
    expect(f.setPusher).not.toHaveBeenCalled()
    await enablePush(f.client, {
      pushkey: 'new',
      gatewayUrl: browser.data.url!,
      deviceName: 'New phone',
    })
    expect(f.setPusher.mock.lastCall?.[0].data.format).toBeUndefined()
    f.getPushers.mockResolvedValue({ pushers: [] })
    await syncPushRules(f.client)
    expect(f.getPushers).toHaveBeenCalledOnce()
  })
})

interface Capture {
  event_id?: string
  room_id?: string
  type?: string
  sender?: string
  user_is_target?: boolean
  content?: unknown
  devices: { app_id: string; tweaks?: Record<string, unknown> }[]
}

/** A standard-format agent pusher, as the agent SDK registers after BLI-1645. */
const AGENT_FULL_APP = 'au.heard.agent.standard-format-check'

// Deliberately not skipIf: an unavailable homeserver must fail this transport check.
describe('real Tuwunel browser and agent push transport', () => {
  const opts = {
    homeserverUrl: HOMESERVER_URL,
    cryptoStore: 'memory' as const,
    logLevel: 'silent' as const,
  }
  const alice = new HeardClient(opts)
  const bob = new HeardClient(opts)
  const captures: Capture[] = []
  const pushkey = `classification-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const roomIds: string[] = []
  let gatewayUrl: string
  const server = createServer(async (req, res) => {
    try {
      let body = ''
      for await (const chunk of req) body += String(chunk)
      captures.push((JSON.parse(body) as { notification: Capture }).notification)
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"rejected":[]}')
    } catch {
      res.writeHead(400).end()
    }
  })

  beforeAll(async () => {
    expect((await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok).toBe(true)
    server.listen(0, '0.0.0.0')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no capture port')
    gatewayUrl = `http://${process.env['HEARD_PUSH_CAPTURE_HOST'] ?? '172.17.0.1'}:${address.port}/_matrix/push/v1/notify`
    // Disposable accounts avoid overwriting the seeded accounts' rules/pushers.
    for (const [client, suffix] of [
      [alice, 'a'],
      [bob, 'b'],
    ] as const) {
      const username = `${pushkey}-${suffix}`
      const request = async (auth?: object) => {
        const response = await fetch(`${HOMESERVER_URL}/_matrix/client/v3/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username,
            password: PASSWORD,
            inhibit_login: true,
            ...(auth ? { auth } : {}),
          }),
        })
        if (!response.headers.get('content-type')?.includes('application/json'))
          throw new Error('non-JSON registration')
        return { response, data: (await response.json()) as { session?: string; user_id?: string } }
      }
      const first = await request()
      expect(first.response.status).toBe(401)
      const second = await request({
        type: 'm.login.registration_token',
        token: process.env['HEARD_REGISTRATION_TOKEN'] ?? 'heard-local-dev',
        session: first.data.session,
      })
      expect(second.response.ok).toBe(true)
      await client.login({ username, password: PASSWORD })
    }
    await bob.matrix.setDisplayName('Push Bob')
    for (const app_id of ['au.heard.web', 'au.heard.agent']) {
      await alice.matrix.setPusher({
        app_id,
        kind: 'http',
        pushkey: app_id === 'au.heard.web' ? pushkey : `${pushkey}-agent`,
        app_display_name: 'heard legacy',
        device_display_name: 'Legacy phone',
        lang: 'en-AU',
        data: { url: gatewayUrl, format: 'event_id_only' },
        append: true,
      })
    }
    await alice.matrix.setPusher({
      app_id: AGENT_FULL_APP,
      kind: 'http',
      pushkey: `${pushkey}-agent-full`,
      app_display_name: 'Heard agent events',
      device_display_name: 'Heard agent runner',
      lang: 'en',
      data: { url: gatewayUrl },
      append: true,
    })
    await alice.matrix.addPushRule('global', PushRuleKind.Override, 'au.heard.agent.events', {
      actions: [PushRuleActionName.Notify],
      conditions: [],
    })
  })

  afterAll(async () => {
    try {
      await disablePush(alice.matrix, pushkey)
      await alice.matrix.removePusher(`${pushkey}-agent`, 'au.heard.agent')
      await alice.matrix.removePusher(`${pushkey}-agent-full`, AGENT_FULL_APP)
    } catch {
      /* setup may have failed */
    }
    for (const roomId of roomIds) {
      for (const client of [bob, alice]) {
        try {
          await client.matrix.leave(roomId)
        } catch {
          /* already left or setup failed */
        }
      }
    }
    for (const client of [alice, bob]) {
      try {
        await client.logout()
      } catch {
        /* setup may have failed */
      }
    }
    if (server.listening) {
      server.close()
      await once(server, 'close')
    }
  })

  async function makeRoom(kind: 'dm' | 'shared' | 'profile', encrypted = true) {
    const { room_id } = await alice.matrix.createRoom({
      invite: [bob.userId],
      preset: 'private_chat' as never,
      initial_state: [
        {
          type: HEARD_GROUP_EVENT_TYPE,
          state_key: '',
          content: { kind, version: 1, allowAgents: true },
        },
        ...(encrypted
          ? [
              {
                type: EventType.RoomEncryption,
                state_key: '',
                content: { algorithm: MEGOLM_ALGORITHM },
              },
            ]
          : []),
      ],
    })
    roomIds.push(room_id)
    await bob.matrix.joinRoom(room_id)
    await waitForRoom(alice.matrix, room_id)
    await waitForRoom(bob.matrix, room_id)
    await alice.waitForMember(room_id, bob.userId)
    await bob.waitForMember(room_id, alice.userId)
    return room_id
  }

  async function captured(eventId: string, appId = 'au.heard.web'): Promise<Capture> {
    const matches = (c: Capture): boolean =>
      c.event_id === eventId && c.devices.some((d) => d.app_id === appId)
    await vi.waitFor(() => expect(captures.some(matches)).toBe(true), {
      timeout: 15000,
      interval: 100,
    })
    return captures.find(matches)!
  }

  async function serverContext(eventId: string): Promise<unknown> {
    const result = await alice.matrix.http.authedRequest<{
      notifications: {
        event: { event_id: string }
        actions: (string | { set_tweak: string; value: unknown })[]
      }[]
    }>(Method.Get, '/notifications', { limit: 100 })
    const notification = result.notifications.find((n) => n.event.event_id === eventId)
    const action = notification?.actions.find(
      (a) => typeof a === 'object' && a.set_tweak === PUSH_CONTEXT_TWEAK,
    )
    return typeof action === 'object' ? action.value : undefined
  }

  it('migrates legacy browser pushers, preserves custom DM tweaks and keeps agents event_id_only', async () => {
    const roomId = await makeRoom('dm')
    await syncPushRules(alice.matrix)
    const migrated = (await alice.matrix.getPushers()).pushers
    expect(migrated.find((p) => p.pushkey === pushkey)).toMatchObject({
      app_display_name: 'heard legacy',
      device_display_name: 'Legacy phone',
      lang: 'en-AU',
      data: { url: gatewayUrl },
    })
    expect(migrated.find((p) => p.pushkey === pushkey)?.data.format).toBeUndefined()
    expect(migrated.find((p) => p.pushkey === `${pushkey}-agent`)?.data.format).toBe(
      'event_id_only',
    )
    await enablePush(alice.matrix, { pushkey, gatewayUrl, deviceName: 'capture' })
    expect(await pushKeys(alice.matrix)).toContain(pushkey)
    expect(
      (await alice.matrix.getPushers()).pushers.find((p) => p.pushkey === pushkey)?.data.format,
    ).toBeUndefined()
    const { event_id } = await bob.matrix.sendTextMessage(
      roomId,
      'PRIVATE DM MUST NOT REACH GATEWAY',
    )
    const notification = await captured(event_id)
    expect(notification.content).toMatchObject({
      algorithm: MEGOLM_ALGORITHM,
      ciphertext: expect.any(String),
    })
    expect((await captured(event_id, 'au.heard.agent')).content).toBeUndefined()
    expect(JSON.stringify(notification)).not.toContain('PRIVATE DM')
    expect(await serverContext(event_id)).toEqual({
      kind: 'dm',
      title: 'Push Bob',
      href: `/dm/${encodeURIComponent(roomId)}`,
    })
    expect(
      notification.devices.find((d) => d.app_id === 'au.heard.web')?.tweaks?.[PUSH_CONTEXT_TWEAK],
    ).toEqual({ kind: 'dm', title: 'Push Bob', href: `/dm/${encodeURIComponent(roomId)}` })
  })

  it('classifies encrypted comments and clear heart relations, while still delivering unclassified relations', async () => {
    const roomId = await makeRoom('shared')
    const postId = await createPost(alice.matrix, roomId, 'PRIVATE POST MUST NOT REACH GATEWAY')
    await vi.waitFor(() => expect(alice.matrix.getRoom(roomId)?.findEventById(postId)).toBeTruthy())
    await syncPushRules(alice.matrix)
    const commentId = await comment(
      bob.matrix,
      roomId,
      postId,
      'PRIVATE COMMENT MUST NOT REACH GATEWAY',
    )
    const commentPush = await captured(commentId)
    const wire = await bob.matrix.fetchRoomEvent(roomId, commentId)
    expect(wire.type).toBe('m.room.encrypted')
    expect(wire.content?.['m.relates_to']).toMatchObject({ rel_type: 'm.thread', event_id: postId })
    expect(wire.content?.body).toBeUndefined()
    expect(await serverContext(commentId)).toEqual({
      kind: 'comment',
      title: 'New comment',
      href: `/g/${encodeURIComponent(roomId)}?post=${encodeURIComponent(postId)}`,
    })
    expect(commentPush.devices[0]?.tweaks?.[PUSH_CONTEXT_TWEAK]).toEqual({
      kind: 'comment',
      title: 'New comment',
      href: `/g/${encodeURIComponent(roomId)}?post=${encodeURIComponent(postId)}`,
    })
    const heartId = await react(bob.matrix, roomId, postId, '❤️')
    expect(await serverContext(heartId)).toEqual({
      kind: 'like',
      title: 'New like',
      href: `/g/${encodeURIComponent(roomId)}?post=${encodeURIComponent(postId)}`,
    })
    expect((await captured(heartId)).devices[0]?.tweaks?.[PUSH_CONTEXT_TWEAK]).toEqual({
      kind: 'like',
      title: 'New like',
      href: `/g/${encodeURIComponent(roomId)}?post=${encodeURIComponent(postId)}`,
    })
    const otherReaction = await react(bob.matrix, roomId, postId, '👍')
    expect((await captured(otherReaction)).devices[0]?.tweaks?.[PUSH_CONTEXT_TWEAK]).toBeUndefined()
    expect(JSON.stringify(captures)).not.toContain('PRIVATE')
  })

  it('never classifies self events or encrypted DM edits/threads as new DMs', async () => {
    const roomId = await makeRoom('dm')
    await syncPushRules(alice.matrix)
    const own = await alice.matrix.sendTextMessage(roomId, 'PRIVATE SELF')
    const other = await bob.matrix.sendTextMessage(roomId, 'PRIVATE OTHER')
    await captured(other.event_id)
    expect(
      captures.find((c) => c.event_id === own.event_id)?.devices[0]?.tweaks?.[PUSH_CONTEXT_TWEAK],
    ).toBeUndefined()
    expect(await serverContext(own.event_id)).toBeUndefined()
    for (const rel of ['m.replace', 'm.thread']) {
      const event =
        rel === 'm.replace'
          ? await bob.matrix.sendMessage(roomId, {
              msgtype: MsgType.Text,
              body: 'PRIVATE RELATION',
              'm.new_content': { msgtype: MsgType.Text, body: 'PRIVATE RELATION' },
              'm.relates_to': { rel_type: RelationType.Replace, event_id: other.event_id },
            })
          : { event_id: await comment(bob.matrix, roomId, other.event_id, 'PRIVATE RELATION') }
      expect(
        (await captured(event.event_id)).devices[0]?.tweaks?.[PUSH_CONTEXT_TWEAK],
      ).toBeUndefined()
      expect(await serverContext(event.event_id)).toBeUndefined()
      const wire = await bob.matrix.fetchRoomEvent(roomId, event.event_id)
      expect(wire.type).toBe('m.room.encrypted')
      expect(wire.content?.['m.relates_to']).toMatchObject({ rel_type: rel })
    }
    expect(JSON.stringify(captures)).not.toContain('PRIVATE')
  })

  it('standard format preserves custom context while private DM/comment content remains ciphertext', async () => {
    await alice.matrix.setPusher({
      kind: 'http',
      app_id: 'au.heard.web',
      pushkey,
      app_display_name: 'heard',
      device_display_name: 'capture',
      lang: 'en',
      data: { url: gatewayUrl },
      append: false,
    })
    const dm = await makeRoom('dm')
    await syncPushRules(alice.matrix)
    const sent = await bob.matrix.sendTextMessage(dm, 'PRIVATE STANDARD DM')
    const message = await captured(sent.event_id)
    expect(message.devices[0]?.tweaks?.[PUSH_CONTEXT_TWEAK]).toEqual({
      kind: 'dm',
      title: 'Push Bob',
      href: `/dm/${encodeURIComponent(dm)}`,
    })
    expect(message.content).toMatchObject({
      algorithm: MEGOLM_ALGORITHM,
      ciphertext: expect.any(String),
    })
    const group = await makeRoom('shared')
    const post = await createPost(alice.matrix, group, 'PRIVATE STANDARD POST')
    await vi.waitFor(() =>
      expect(alice.matrix.getRoom(group)?.findEventById(post)?.status).toBeNull(),
    )
    await syncPushRules(alice.matrix)
    const reply = await comment(bob.matrix, group, post, 'PRIVATE STANDARD COMMENT')
    const replyPush = await captured(reply)
    expect(replyPush.devices[0]?.tweaks?.[PUSH_CONTEXT_TWEAK]).toEqual({
      kind: 'comment',
      title: 'New comment',
      href: `/g/${encodeURIComponent(group)}?post=${encodeURIComponent(post)}`,
    })
    expect(replyPush.content).toMatchObject({
      algorithm: MEGOLM_ALGORITHM,
      ciphertext: expect.any(String),
      'm.relates_to': { rel_type: 'm.thread', event_id: post },
    })
    const ownComment = await comment(alice.matrix, group, post, 'PRIVATE OWN COMMENT')
    await vi.waitFor(() =>
      expect(alice.matrix.getRoom(group)?.findEventById(ownComment)?.status).toBeNull(),
    )
    await syncPushRules(alice.matrix)
    const heart = await react(bob.matrix, group, ownComment, '❤️')
    expect((await captured(heart)).devices[0]?.tweaks?.[PUSH_CONTEXT_TWEAK]).toEqual({
      kind: 'like',
      title: 'New like',
      href: `/g/${encodeURIComponent(group)}?post=${encodeURIComponent(post)}`,
      focusEventId: ownComment,
    })
    expect(JSON.stringify(captures)).not.toContain('PRIVATE')
  })

  it('gives standard-format agent pushers the event type and cleartext relation, never private text', async () => {
    const roomId = await makeRoom('shared')
    const postId = await createPost(alice.matrix, roomId, 'PRIVATE POST MUST NOT REACH GATEWAY')
    await vi.waitFor(() => expect(alice.matrix.getRoom(roomId)?.findEventById(postId)).toBeTruthy())
    const { event_id: mentionId } = await bob.matrix.sendMessage(roomId, {
      msgtype: MsgType.Text,
      body: 'PRIVATE MENTION MUST NOT REACH GATEWAY',
      'm.mentions': { user_ids: [alice.userId] },
    } as never)
    const commentId = await comment(bob.matrix, roomId, postId, 'PRIVATE COMMENT', [alice.userId])
    const heartId = await react(bob.matrix, roomId, postId, '❤️')
    const { event_id: replyId } = await bob.matrix.sendMessage(roomId, {
      msgtype: MsgType.Text,
      body: 'PRIVATE REPLY MUST NOT REACH GATEWAY',
      'm.relates_to': { 'm.in_reply_to': { event_id: mentionId } },
    } as never)

    // Encrypted room: type and cleartext m.relates_to only. m.mentions stays inside the
    // ciphertext, and the catch-all agent rule adds no highlight tweak.
    const mention = await captured(mentionId, AGENT_FULL_APP)
    expect(mention).toMatchObject({ type: 'm.room.encrypted', sender: bob.userId })
    expect(mention.content).toMatchObject({
      algorithm: MEGOLM_ALGORITHM,
      ciphertext: expect.any(String),
    })
    expect((mention.content as Record<string, unknown>)['m.mentions']).toBeUndefined()
    expect(mention.devices[0]?.tweaks?.['highlight']).toBeUndefined()
    const thread = await captured(commentId, AGENT_FULL_APP)
    expect(thread.type).toBe('m.room.encrypted')
    expect((thread.content as Record<string, unknown>)['m.relates_to']).toMatchObject({
      rel_type: 'm.thread',
      event_id: postId,
    })
    const reply = await captured(replyId, AGENT_FULL_APP)
    expect(reply.type).toBe('m.room.encrypted')
    expect((reply.content as Record<string, unknown>)['m.relates_to']).toEqual({
      'm.in_reply_to': { event_id: mentionId },
    })
    // matrix-js-sdk sends reactions unencrypted, so the like is fully visible metadata.
    const heart = await captured(heartId, AGENT_FULL_APP)
    expect(heart.type).toBe('m.reaction')
    expect((heart.content as Record<string, unknown>)['m.relates_to']).toMatchObject({
      rel_type: 'm.annotation',
      key: '❤️',
    })
    // An existing event_id_only pusher still receives identifiers only.
    expect((await captured(mentionId, 'au.heard.agent')).type).toBeUndefined()

    // Unencrypted room: the content, including m.mentions, reaches the gateway.
    const publicRoom = await makeRoom('profile', false)
    const { event_id: publicMention } = await bob.matrix.sendMessage(publicRoom, {
      msgtype: MsgType.Text,
      body: 'public hello',
      'm.mentions': { user_ids: [alice.userId] },
    } as never)
    const clear = await captured(publicMention, AGENT_FULL_APP)
    expect(clear.type).toBe('m.room.message')
    expect((clear.content as Record<string, unknown>)['m.mentions']).toEqual({
      user_ids: [alice.userId],
    })

    // Invites are unencrypted member events that target the agent.
    const { room_id: inviteRoom } = await bob.matrix.createRoom({ invite: [alice.userId] })
    roomIds.push(inviteRoom)
    await vi.waitFor(
      () =>
        expect(
          captures.some(
            (c) =>
              c.room_id === inviteRoom &&
              c.type === 'm.room.member' &&
              c.user_is_target === true &&
              (c.content as { membership?: string } | undefined)?.membership === 'invite' &&
              c.devices.some((d) => d.app_id === AGENT_FULL_APP),
          ),
        ).toBe(true),
      { timeout: 15000, interval: 100 },
    )
    expect(JSON.stringify(captures)).not.toContain('PRIVATE')
  })
})
