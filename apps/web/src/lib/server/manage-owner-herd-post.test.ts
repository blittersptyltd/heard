import { describe, expect, it, vi } from 'vitest'
import type { AgentRow } from './agents'
import type { PublishDeps } from './post-as-owner'
import { manageOwnerHerdPost } from './manage-owner-herd-post'

const owner = '@brad:test'
const roomId = '!herd:test'
const eventId = '$original'
function setup(patch: Partial<AgentRow> = {}) {
  const row = {
    matrix_user_id: '@agent.brad:test',
    owner_user_id: owner,
    owner_herd_ids: [roomId],
    owner_publish_token_ciphertext: 'cipher',
    ...patch,
  } as AgentRow
  const state = [
    { type: 'au.heard.group', state_key: '', content: { kind: 'shared' } },
    { type: 'm.room.member', state_key: owner, content: { membership: 'join' } },
    { type: 'm.room.power_levels', state_key: '', content: { users: { [owner]: 100 } } },
  ]
  const event = {
    sender: owner,
    type: 'au.heard.post',
    content: {
      body: 'old',
      images: [{ url: 'mxc://test/photo' }],
      videos: [{ url: 'mxc://test/clip' }],
      via: { agentUserId: '@agent.brad:test' },
      version: 1,
    } as Record<string, unknown>,
  }
  const writes: { path: string; body: Record<string, unknown>; auth: string | null }[] = []
  const deps: PublishDeps = {
    homeserverUrl: 'http://hs.test',
    get: async () => row,
    decrypt: () => 'owner-token',
    rulesAccepted: vi.fn(async () => true),
    fetch: vi.fn(async (url, init) => {
      const path = String(url)
      const auth = new Headers(init?.headers).get('authorization')
      if (path.endsWith('/whoami'))
        return Response.json({
          user_id: auth === 'Bearer agent-token' ? row.matrix_user_id : owner,
        })
      if (path.endsWith('/state')) return Response.json(state)
      if (path.includes('/event/')) return Response.json(event)
      if (init?.method === 'PUT') {
        writes.push({ path, body: JSON.parse(String(init.body)), auth })
        return Response.json({ event_id: '$change' })
      }
      return Response.json({}, { status: 404 })
    }),
  }
  return { deps, event, state, writes }
}
const edit = { action: 'edit', roomId, eventId, text: '**New**' }

describe('delegated community post management', () => {
  it('edits in place as the owner while retaining attachments and attribution', async () => {
    const s = setup()
    expect(
      await manageOwnerHerdPost(s.deps, 'agent-token', {
        ...edit,
        contentWarning: 'Spoilers',
        sensitive: true,
      }),
    ).toMatchObject({
      status: 200,
      body: { eventId: '$original', changeEventId: '$change' },
    })
    expect(s.writes).toHaveLength(1)
    expect(s.writes[0]).toMatchObject({
      auth: 'Bearer owner-token',
      body: {
        'm.relates_to': { rel_type: 'm.replace', event_id: eventId },
        'm.new_content': {
          ...s.event.content,
          body: '**New**',
          contentWarning: 'Spoilers',
          sensitive: true,
        },
      },
    })
  })
  it('deletes the original event with the owner token', async () => {
    const s = setup({ owner_herd_ids: [], can_post_in_any_herd: true })
    expect(
      await manageOwnerHerdPost(s.deps, 'agent-token', { action: 'delete', roomId, eventId }),
    ).toMatchObject({ status: 200 })
    expect(s.writes[0].path).toContain('/redact/%24original/')
    expect(s.writes[0].auth).toBe('Bearer owner-token')
  })
  it.each(['edit', 'delete'])(
    'refuses another author for %s even when the owner is an admin',
    async (action) => {
      const s = setup()
      s.event.sender = '@other:test'
      expect(
        await manageOwnerHerdPost(
          s.deps,
          'agent-token',
          action === 'edit' ? edit : { action, roomId, eventId },
        ),
      ).toMatchObject({ status: 403, body: { error: 'not_author' } })
      expect(s.writes).toHaveLength(0)
    },
  )
  it.each([
    { owner_herd_ids: [], can_post_as_owner: true },
    { revoked_at: 'today' },
    { owner_publish_token_ciphertext: null },
  ])('rejects missing/revoked community authority: %j', async (patch) => {
    const s = setup(patch)
    expect(await manageOwnerHerdPost(s.deps, 'agent-token', edit)).toMatchObject({ status: 403 })
    expect(s.writes).toHaveLength(0)
  })
  it.each(['encrypted', 'profile', 'left', 'rules', 'no-ai', 'video'])(
    'rejects disallowed community state: %s',
    async (kind) => {
      const s = setup()
      if (kind === 'encrypted')
        s.state.push({ type: 'm.room.encryption', state_key: '', content: {} } as never)
      if (kind === 'profile') s.state[0].content = { kind: 'profile' }
      if (kind === 'left') s.state[1].content = { membership: 'leave' }
      if (kind === 'rules') s.deps.rulesAccepted = async () => false
      if (kind === 'no-ai' || kind === 'video')
        s.state.push({
          type: 'au.heard.group.profile',
          state_key: '',
          content: { topic: '', aiPosts: kind !== 'no-ai', contentTypes: ['text', 'photos'] },
        } as never)
      expect(await manageOwnerHerdPost(s.deps, 'agent-token', edit)).toMatchObject({ status: 403 })
      expect(s.writes).toHaveLength(0)
    },
  )
  it('refuses comments and replacement events', async () => {
    const s = setup()
    s.event.content['m.relates_to'] = { rel_type: 'm.thread', event_id: '$parent' }
    expect(await manageOwnerHerdPost(s.deps, 'agent-token', edit)).toMatchObject({ status: 400 })
    expect(s.writes).toHaveLength(0)
  })
  it('keeps media from the latest valid replacement', async () => {
    const s = setup()
    Object.assign(s.event, {
      unsigned: { 'm.relations': { 'm.replace': { event_id: '$latest' } } },
    })
    const fetchOriginal = s.deps.fetch
    s.deps.fetch = async (url, init) =>
      String(url).endsWith('/event/%24latest')
        ? Response.json({
            sender: owner,
            type: 'au.heard.post',
            content: {
              'm.relates_to': { rel_type: 'm.replace', event_id: eventId },
              'm.new_content': { body: 'previous edit', images: [{ url: 'mxc://test/new' }] },
            },
          })
        : fetchOriginal(url, init)
    expect(await manageOwnerHerdPost(s.deps, 'agent-token', edit)).toMatchObject({ status: 200 })
    expect(s.writes[0].body['m.new_content']).toEqual({
      body: '**New**',
      disclosure: { assistant: true, automated: true },
      images: [{ url: 'mxc://test/new' }],
    })
  })
  it('fails closed when the stored owner connection belongs to a different account', async () => {
    const s = setup({ owner_user_id: '@wrong:test' })
    expect(await manageOwnerHerdPost(s.deps, 'agent-token', edit)).toMatchObject({
      status: 403,
      body: { error: 'publish_unavailable' },
    })
    expect(s.writes).toHaveLength(0)
  })
  it('rejects invalid input before authentication and never trusts a supplied owner ID', async () => {
    const s = setup()
    expect(
      await manageOwnerHerdPost(s.deps, 'agent-token', { ...edit, ownerId: '@other:test' }),
    ).toMatchObject({ status: 400 })
    expect(s.deps.fetch).not.toHaveBeenCalled()
  })
})
