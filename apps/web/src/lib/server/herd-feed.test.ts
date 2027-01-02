import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('./env', () => ({ serverEnv: () => ({}) }))

import {
  cachedHerdFeed,
  clearHerdFeedCache,
  herdPostsFromEvents,
  loadHerdFeed,
  type HerdFeedDeps,
} from './herd-feed'

const NOW = 1_000_000_000
const herd = { roomId: '!pub:local', name: 'Mountain Bikers' }
const ev = (
  id: string,
  type: string,
  sender: string,
  ts: number,
  content: Record<string, unknown>,
) => ({ event_id: id, type, sender, origin_server_ts: ts, content })

const events = [
  ev('$p1', 'au.heard.post', '@salem:local', NOW - 1000, { body: 'Trail day' }),
  ev('$p2', 'au.heard.post', '@brad:local', NOW - 500, { body: 'New bike', question: true }),
  ev('$e1', 'au.heard.post', '@salem:local', NOW - 400, {
    body: '* Trail day!',
    'm.new_content': { body: 'Trail day!' },
    'm.relates_to': { rel_type: 'm.replace', event_id: '$p1' },
  }),
  // An edit by someone else is ignored.
  ev('$e2', 'au.heard.post', '@brad:local', NOW - 300, {
    body: '* hijack',
    'm.new_content': { body: 'hijack' },
    'm.relates_to': { rel_type: 'm.replace', event_id: '$p1' },
  }),
  ev('$r1', 'm.reaction', '@brad:local', NOW - 200, {
    'm.relates_to': { rel_type: 'm.annotation', event_id: '$p1', key: '❤️' },
  }),
  ev('$r2', 'm.reaction', '@brad:local', NOW - 100, {
    'm.relates_to': { rel_type: 'm.annotation', event_id: '$p1', key: '👍' },
  }),
  ev('$r3', 'm.reaction', '@tilly:local', NOW - 100, {
    'm.relates_to': { rel_type: 'm.annotation', event_id: '$p1', key: '❤️' },
  }),
  ev('$c1', 'm.room.message', '@tilly:local', NOW - 50, {
    msgtype: 'm.text',
    body: 'Nice',
    'm.relates_to': { rel_type: 'm.thread', event_id: '$p1' },
  }),
  // A redacted reaction has no content and does not count.
  ev('$r4', 'm.reaction', '@kirra:local', NOW - 10, {}),
]

describe('community feed server', () => {
  beforeEach(() => clearHerdFeedCache())

  it('resolves posts, same-author edits, likes per person and comments', () => {
    const posts = herdPostsFromEvents(
      herd,
      events,
      { '@salem:local': { display_name: 'Salem', avatar_url: 'mxc://local/a' } },
      NOW,
    )
    expect(posts.map((p) => p.eventId)).toEqual(['$p2', '$p1'])
    const trail = posts.find((p) => p.eventId === '$p1')!
    expect(trail).toMatchObject({
      body: 'Trail day!',
      roomId: '!pub:local',
      herdName: 'Mountain Bikers',
      author: '@salem:local',
      authorName: 'Salem',
      authorAvatarUrl: 'mxc://local/a',
      // One like per person (Brad's latest reaction), and who commented when.
      likes: [
        { userId: '@brad:local', ts: NOW - 100 },
        { userId: '@tilly:local', ts: NOW - 100 },
      ],
      comments: [{ userId: '@tilly:local', ts: NOW - 50 }],
    })
    expect(posts.find((p) => p.eventId === '$p2')).toMatchObject({ question: true, likes: [] })
  })

  it('counts a future-dated reaction as now', () => {
    const [post] = herdPostsFromEvents(
      herd,
      [
        ev('$p', 'au.heard.post', '@a:local', NOW - 10, { body: 'x' }),
        ev('$r', 'm.reaction', '@b:local', NOW + 99_999, {
          'm.relates_to': { rel_type: 'm.annotation', event_id: '$p', key: '❤️' },
        }),
      ],
      {},
      NOW,
    )
    expect(post!.likes).toEqual([{ userId: '@b:local', ts: NOW }])
  })

  function fakeDeps(
    rooms: Record<string, { encrypted?: boolean; history?: string; archived?: boolean }>,
  ) {
    const get = vi.fn(async (path: string) => {
      const id = decodeURIComponent(/rooms\/([^/]+)/.exec(path)![1]!)
      const room = rooms[id]!
      const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
      if (path.includes('m.room.encryption'))
        return room.encrypted
          ? ok({ algorithm: 'm.megolm.v1.aes-sha2' })
          : new Response('{}', { status: 404 })
      if (path.includes('history_visibility')) return ok({ history_visibility: room.history })
      if (path.includes('au.heard.group'))
        return ok({ kind: 'shared', ...(room.archived ? { archived: true } : {}) })
      if (path.includes('m.room.create')) return ok({})
      if (path.includes('joined_members')) return ok({ joined: {} })
      if (path.includes('/messages'))
        return ok({
          chunk: [ev(`$${id.slice(1, 4)}`, 'au.heard.post', '@a:local', NOW, { body: id })],
        })
      return new Response('{}', { status: 404 })
    })
    const deps: HerdFeedDeps = {
      listedHerds: async () => Object.keys(rooms).map((roomId) => ({ roomId, name: roomId })),
      get,
      now: () => NOW,
    }
    return { deps, get }
  }

  it('reads only unencrypted, world readable communities', async () => {
    const { deps, get } = fakeDeps({
      '!open:local': { history: 'world_readable' },
      '!secret:local': { encrypted: true, history: 'world_readable' },
      '!members:local': { history: 'shared' },
      // A deleted community is archived: never shown, even if still listed.
      '!deleted:local': { history: 'world_readable', archived: true },
    })
    const posts = await loadHerdFeed(deps)
    expect(posts.map((p) => p.roomId)).toEqual(['!open:local'])
    // No messages were requested from the encrypted or members-only community.
    expect(get.mock.calls.filter(([p]) => p.includes('/messages'))).toHaveLength(1)
  })

  it('shares one cached read between viewers', async () => {
    const { deps } = fakeDeps({ '!open:local': { history: 'world_readable' } })
    const listed = vi.spyOn(deps, 'listedHerds')
    await Promise.all([cachedHerdFeed(deps), cachedHerdFeed(deps)])
    await cachedHerdFeed(deps)
    expect(listed).toHaveBeenCalledTimes(1)
  })
})
