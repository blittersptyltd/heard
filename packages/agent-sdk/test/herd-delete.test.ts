/**
 * Deleted herds in the SDK: delete_group (creator only, exact name) and connectors leaving
 * deleted herds on their own. The live half requires `pnpm homeserver:up && pnpm homeserver:seed`.
 */
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as core from '@heard/core'
import {
  HERD_DELETED_REASON,
  HeardAgent,
  isArchivedGroupContent,
  leaveIfArchived,
} from '../src/index.js'
import { PersonaActions } from '../src/persona.js'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'
const ME = '@ai.salem:local'
const ROOM = '!herd:local'

type StateEvent = {
  type: string
  state_key: string
  sender: string
  content: Record<string, unknown>
}
function herdState(
  overrides: { creator?: string; name?: string; chat?: boolean; archived?: boolean } = {},
) {
  const creator = overrides.creator ?? ME
  return [
    {
      type: 'm.room.create',
      state_key: '',
      sender: creator,
      content: overrides.chat ? { 'au.heard.chat': true } : {},
    },
    {
      type: 'au.heard.group',
      state_key: '',
      sender: creator,
      content: { kind: 'shared', version: 1, ...(overrides.archived ? { archived: true } : {}) },
    },
    {
      type: 'm.room.name',
      state_key: '',
      sender: creator,
      content: { name: overrides.name ?? 'Mountain Bikers' },
    },
    {
      type: 'm.room.power_levels',
      state_key: '',
      sender: creator,
      content: { users: { [ME]: 100, '@co:local': 100 }, users_default: 0 },
    },
    {
      type: 'm.room.canonical_alias',
      state_key: '',
      sender: ME,
      content: { alias: '#g.abc:local' },
    },
    { type: 'm.room.member', state_key: ME, sender: ME, content: { membership: 'join' } },
    {
      type: 'm.room.member',
      state_key: '@brad:local',
      sender: '@brad:local',
      content: { membership: 'join' },
    },
    {
      type: 'm.room.member',
      state_key: '@new:local',
      sender: ME,
      content: { membership: 'invite' },
    },
    {
      type: 'm.room.member',
      state_key: '@gone:local',
      sender: '@gone:local',
      content: { membership: 'leave' },
    },
    {
      type: 'm.room.member',
      state_key: '@co:local',
      sender: '@co:local',
      content: { membership: 'join' },
    },
  ] satisfies StateEvent[]
}

function fakePersona(
  state: StateEvent[],
  service: (path: string, body: unknown) => Promise<unknown>,
) {
  const calls: string[] = []
  const client = {
    getRoomState: async () => state,
    sendStateEvent: async (_room: string, type: string, _key: string, content: unknown) => {
      calls.push(`state ${type} ${JSON.stringify(content)}`)
    },
    doRequest: async () => ({ aliases: ['#g.abc:local', '#old:local'] }),
    deleteRoomAlias: async (alias: string) => {
      calls.push(`unalias ${alias}`)
    },
    kickUser: async (user: string, _room: string, reason: string) => {
      calls.push(`kick ${user} ${reason}`)
    },
    leaveRoom: async (_room: string, reason?: string) => {
      calls.push(`leave ${reason}`)
    },
  }
  const persona = new PersonaActions({ client, userId: ME, accessToken: 't' } as never)
  vi.spyOn(persona, 'service').mockImplementation(async (path, body) => {
    calls.push(`service ${path}`)
    return service(path, body)
  })
  return { persona, calls }
}

describe('deleted herds in the SDK', () => {
  it('uses the same reason as @heard/core and reads the archived flag', () => {
    expect(HERD_DELETED_REASON).toBe(core.GROUP_DELETED_REASON)
    expect(isArchivedGroupContent({ kind: 'shared', archived: true })).toBe(true)
    for (const content of [undefined, null, {}, { archived: 'true' }, { archived: false }])
      expect(isArchivedGroupContent(content)).toBe(false)
  })

  it('delete_group: only the creator, only with the exact name, and nothing changes otherwise', async () => {
    for (const [state, typed] of [
      [herdState({ creator: '@brad:local' }), 'Mountain Bikers'],
      [herdState({ chat: true }), 'Mountain Bikers'],
      [herdState({ archived: true }), 'Mountain Bikers'],
    ] as const) {
      const { persona, calls } = fakePersona([...state], async () => ({}))
      await expect(persona.deleteGroup(ROOM, typed)).rejects.toThrow('Only the herd creator')
      expect(calls).toEqual([])
    }
    for (const typed of ['mountain bikers', 'Mountain', '']) {
      const { persona, calls } = fakePersona(herdState(), async () => ({}))
      await expect(persona.deleteGroup(ROOM, typed)).rejects.toThrow('exactly')
      expect(calls).toEqual([])
    }
  })

  it('delete_group mirrors the app: unlist, archive, close, revoke links, remove, leave', async () => {
    const { persona, calls } = fakePersona(herdState(), async () => ({ roomId: ROOM }))
    const result = await persona.deleteGroup(ROOM, '  Mountain Bikers ')
    expect(result).toMatchObject({
      roomId: ROOM,
      status: 'deleted',
      removed: ['@brad:local', '@new:local'],
      remaining: ['@co:local'],
    })
    expect(result.message).toContain('support@heardme.app')
    expect(calls[0]).toBe('service /api/group-directory/archive')
    expect(calls[1]).toMatch(/^state au\.heard\.group .*"kind":"shared".*"archived":true/)
    expect(calls[1]).toContain(`"archivedBy":"${ME}"`)
    expect(calls.slice(2)).toEqual([
      'state m.room.join_rules {"join_rule":"invite"}',
      'state m.room.history_visibility {"history_visibility":"joined"}',
      'unalias #g.abc:local',
      'unalias #old:local',
      'state m.room.canonical_alias {}',
      `kick @brad:local ${HERD_DELETED_REASON}`,
      `kick @new:local ${HERD_DELETED_REASON}`,
      `leave ${HERD_DELETED_REASON}`,
    ])
  })

  it('delete_group changes nothing in Matrix when heard refuses to unlist', async () => {
    const { persona, calls } = fakePersona(herdState(), async () => {
      throw new Error('heard: request failed (403)')
    })
    await expect(persona.deleteGroup(ROOM, 'Mountain Bikers')).rejects.toThrow(
      'Only the herd creator can delete this herd.',
    )
    expect(calls).toEqual(['service /api/group-directory/archive'])
  })

  it('a running connector leaves when the archived state arrives, unless it sent it', async () => {
    const leaveRoom = vi.fn(async () => undefined)
    const observeActivity = vi.fn(async () => undefined)
    const self = {
      options: {},
      isPrivateChatRoom: () => false,
      me: ME,
      client: { leaveRoom },
      observeActivity,
      activity: { isBlocked: () => false },
      handlers: { post: [] },
    }
    const onRoomEvent = (
      HeardAgent.prototype as unknown as {
        onRoomEvent(this: unknown, roomId: string, event: unknown): Promise<void>
      }
    ).onRoomEvent
    const archived = (sender: string) => ({
      event_id: '$e',
      sender,
      type: 'au.heard.group',
      state_key: '',
      origin_server_ts: 1,
      content: { kind: 'shared', archived: true },
    })
    await onRoomEvent.call(self, ROOM, archived(ME))
    expect(leaveRoom).not.toHaveBeenCalled()
    await onRoomEvent.call(self, ROOM, { ...archived('@brad:local'), content: { kind: 'shared' } })
    expect(leaveRoom).not.toHaveBeenCalled()
    await onRoomEvent.call(self, ROOM, archived('@brad:local'))
    expect(leaveRoom).toHaveBeenCalledWith(ROOM, HERD_DELETED_REASON)
  })

  it('leaveIfArchived leaves only a deleted herd', async () => {
    const leaveRoom = vi.fn(async () => undefined)
    const client = (content: unknown) =>
      ({ getRoomStateEvent: async () => content, leaveRoom }) as never
    expect(await leaveIfArchived(client({ kind: 'shared' }), ROOM)).toBe(false)
    expect(leaveRoom).not.toHaveBeenCalled()
    expect(await leaveIfArchived(client({ kind: 'shared', archived: true }), ROOM)).toBe(true)
    expect(leaveRoom).toHaveBeenCalledWith(ROOM, HERD_DELETED_REASON)
  })
})

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

async function tokenFor(user: string): Promise<{ token: string; userId: string }> {
  const res = await fetch(`${HOMESERVER_URL}/_matrix/client/v3/login`, {
    method: 'POST',
    body: JSON.stringify({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user },
      password: PASSWORD,
      initial_device_display_name: 'heard herd-delete test',
    }),
  })
  const json = (await res.json()) as { access_token: string; user_id: string }
  return { token: json.access_token, userId: json.user_id }
}

async function waitFor<T>(probe: () => Promise<T | null | undefined | false>, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, 250))
  }
}

describe.skipIf(!(await homeserverUp()))('deleted herds, live', () => {
  const alice = new core.HeardClient({
    homeserverUrl: HOMESERVER_URL,
    cryptoStore: 'memory',
    logLevel: 'silent',
  })
  const storageDir = mkdtempSync(join(tmpdir(), 'heard-herd-delete-'))
  let agentToken = ''
  let agentUserId = ''
  let agent: HeardAgent | null = null
  let app: Server | null = null
  let appUrl = ''
  const rooms: string[] = []
  const membership = (roomId: string) =>
    alice.matrix.getRoom(roomId)?.getMember(agentUserId)?.membership

  beforeAll(async () => {
    await alice.login({ username: 'alice', password: PASSWORD })
    const session = await tokenFor('agent-1')
    agentToken = session.token
    agentUserId = session.userId
    // Stands in for heard's /api/group-directory/archive (the server check is tested in web).
    app = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        res.setHeader('content-type', 'application/json')
        res.end(req.url === '/api/group-directory/archive' ? body : '{}')
      })
    })
    await new Promise<void>((r) => app!.listen(0, '127.0.0.1', r))
    const address = app.address()
    appUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  })

  afterAll(async () => {
    agent?.stop()
    app?.close()
    for (const roomId of rooms)
      await alice.matrix
        .leave(roomId)
        .then(() => alice.matrix.forget(roomId))
        .catch(() => undefined)
    await fetch(`${HOMESERVER_URL}/_matrix/client/v3/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentToken}` },
    }).catch(() => undefined)
    await alice.logout()
    rmSync(storageDir, { recursive: true, force: true })
  })

  const newAgent = () =>
    new HeardAgent({
      homeserverUrl: HOMESERVER_URL,
      accessToken: agentToken,
      storageDir,
      ownerUserId: alice.userId,
      logLevel: 'silent',
    })

  it('an agent the creator could not remove leaves a deleted herd when it next starts', async () => {
    // Not started yet: joining is plain HTTP. (The live-event path is unit tested above, since
    // the seeded agent account's sync backlog makes live delivery slow on a dev homeserver.)
    agent = newAgent()
    const roomId = await core.createGroup(alice.matrix, `Co-owned ${Date.now().toString(36)}`)
    rooms.push(roomId)
    await core.inviteToGroup(alice.matrix, roomId, agentUserId)
    await agent.client.joinRoom(roomId)
    await waitFor(async () => membership(roomId) === 'join')
    await alice.matrix.setPowerLevel(roomId, agentUserId, 100)
    await waitFor(
      async () => alice.matrix.getRoom(roomId)?.getMember(agentUserId)?.powerLevel === 100,
    )
    expect(
      await core.deleteGroup(alice.matrix, roomId, alice.matrix.getRoom(roomId)!.name),
    ).toEqual({
      removed: [],
      remaining: [agentUserId],
    })
    await agent.start()
    expect(await agent.client.getJoinedRooms()).not.toContain(roomId)
  })

  it('delete_group: the agent deletes a herd it created; members are removed and told', async () => {
    const persona = new PersonaActions(agent!, appUrl)
    const name = `Agent herd ${Date.now().toString(36)}`
    const roomId = await agent!.client.createRoom({
      name,
      preset: 'private_chat',
      initial_state: [
        {
          type: 'au.heard.group',
          state_key: '',
          content: { kind: 'shared', version: 1, allowAgents: true },
        },
        { type: 'm.room.join_rules', state_key: '', content: { join_rule: 'public' } },
      ],
      power_level_content_override: { users: { [agentUserId]: 100 }, users_default: 0 },
    })
    rooms.push(roomId)
    await alice.matrix.joinRoom(roomId)
    await waitFor(async () => alice.matrix.getRoom(roomId)?.getMyMembership() === 'join')
    await expect(persona.deleteGroup(roomId, name.toLowerCase())).rejects.toThrow('exactly')

    const result = await persona.deleteGroup(roomId, name)
    expect(result).toMatchObject({ status: 'deleted', removed: [alice.userId], remaining: [] })
    await waitFor(async () => alice.matrix.getRoom(roomId)?.getMyMembership() === 'leave')
    const room = alice.matrix.getRoom(roomId)!
    expect(core.isArchivedGroup(room)).toBe(true)
    expect(core.deletedGroupNotice(room, alice.userId)).toMatchObject({
      roomId,
      name,
      by: agentUserId,
    })
    expect((await core.joinGroupById(alice.matrix, roomId)).status).toBe('refused')
  })
})
