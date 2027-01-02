import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/activitypub/discussion/[eventId]/route'
import { owner, actor, context, personaReplyActivity } from './protocol'
import { publicReply, runReplyWorker } from './persona-replies'
import { exchange, replyRecipient } from './transport'
import { whoIs } from '../matrix-auth'

const remote = 'https://social.example/ap/users/123'
const object = remote + '/statuses/1'
const input = {
  action: 'reply',
  id: 'aa8d8d60-fee7-4e3a-8a53-24bf2819709a',
  actor: remote,
  object,
  body: 'Thanks <Brad>!',
}
const p = {
  enabled: true,
  room_id: '!room',
  enabled_at: '2026-01-01',
  signing_key: 'key',
  discussion_moderator: '@brad:heardme.app',
}
const initial = {
  id: input.id,
  parent_actor: remote,
  parent_object: object,
  event_id: '$photo',
  inbox: remote + '/inbox',
  recipient_name: '@brad@social.example',
  body: input.body,
  created_at: '2026-01-02T00:00:00Z',
  due_at: '2026-01-02',
  attempted: false,
  delivered: false,
  withdrawn: false,
}
let row: typeof initial | null
let answer: typeof initial | null
let parentVisible: boolean
let photoPublic: boolean
vi.mock('../matrix-auth', () => ({ whoIs: vi.fn() }))
vi.mock('./store', () => ({
  pilot: async () => p,
  actorForPost: async () => p,
  signingKey: async () => 'key',
}))
vi.mock('./source', () => ({ publicPhoto: async () => (photoPublic ? {} : null) }))
vi.mock('./transport', async (original) => ({
  ...(await original<typeof import('./transport')>()),
  exchange: vi.fn(),
  replyRecipient: vi.fn(),
}))
vi.mock('../supabase-admin', () => ({
  createAdminClient: () => ({
    rpc: () => ({
      throwOnError: async () => ({ data: row && !row.withdrawn ? [{ ...row }] : [] }),
    }),
    from: (table: string) => {
      let result = () =>
        table === 'activitypub_reply_parents' ? (parentVisible ? { object_id: object } : null) : row
      const query = {
        eq: (column: string, value: string) => {
          if (column === 'id' && value === answer?.id) result = () => answer
          return query
        },
        select: () => query,
        maybeSingle: () => query,
        upsert: (value: Partial<typeof initial>) => {
          result = () => (row ??= { ...initial, ...value })
          return query
        },
        update: (patch: Partial<typeof initial>) => {
          result = () => row && Object.assign(row, patch)
          return query
        },
        throwOnError: async () => ({ data: result() }),
      }
      return query
    },
  }),
}))
function post(body: typeof input & { answer?: string } = input) {
  return POST(
    new NextRequest('https://heardme.app/api/activitypub/discussion/%24photo', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ eventId: '$photo' }) },
  )
}
beforeEach(() => {
  row = null
  answer = null
  parentVisible = true
  photoPublic = true
  vi.resetAllMocks()
  vi.mocked(whoIs).mockResolvedValue(owner)
  vi.mocked(replyRecipient).mockResolvedValue({
    inbox: initial.inbox,
    recipient_name: initial.recipient_name,
  })
  vi.mocked(exchange).mockResolvedValue(Buffer.alloc(0))
})
it('requires the social persona and an eligible public parent', async () => {
  vi.mocked(whoIs).mockResolvedValue(p.discussion_moderator)
  expect((await post()).status).toBe(403)
  vi.mocked(whoIs).mockResolvedValue(owner)
  parentVisible = false
  expect((await post()).status).toBe(404)
  parentVisible = true
  photoPublic = false
  expect((await post()).status).toBe(404)
  expect(replyRecipient).not.toHaveBeenCalled()
})
it('reuses the submission and remote activity on retry and addresses the parent author', async () => {
  expect((await post()).status).toBe(202)
  expect((await post()).status).toBe(202)
  expect((await post({ ...input, body: 'Different reply' })).status).toBe(409)
  expect(replyRecipient).toHaveBeenCalledTimes(1)
  vi.mocked(exchange).mockRejectedValueOnce(new Error('Response lost'))
  await expect(runReplyWorker()).rejects.toThrow()
  expect(row).toMatchObject({ attempted: true, delivered: false })
  await runReplyWorker()
  expect(exchange).toHaveBeenCalledTimes(2)
  const activity = personaReplyActivity(initial, 'Create')
  expect(activity).toMatchObject({
    actor,
    to: [context + '#Public', remote],
    object: {
      id: actor + '/replies/' + input.id,
      inReplyTo: object,
      tag: [{ type: 'Mention', href: remote, name: initial.recipient_name }],
      content: '<p>Thanks &lt;Brad&gt;!</p>',
    },
  })
  expect(vi.mocked(exchange).mock.calls[0]).toEqual([initial.inbox, 'key', activity, actor])
  expect(vi.mocked(exchange).mock.calls[1]).toEqual(vi.mocked(exchange).mock.calls[0])
  await runReplyWorker()
  expect(exchange).toHaveBeenCalledTimes(2)
})
it('withdraws even after a lost delivery response and hides the public object immediately', async () => {
  await post()
  vi.mocked(exchange).mockRejectedValueOnce(new Error('Response lost'))
  await expect(runReplyWorker()).rejects.toThrow()
  parentVisible = false
  expect(await publicReply(p, input.id)).toBeNull()
  await runReplyWorker()
  expect(exchange).toHaveBeenLastCalledWith(
    initial.inbox,
    'key',
    personaReplyActivity(initial, 'Delete'),
    actor,
  )
  expect(row).toMatchObject({ withdrawn: true })
})
it('drops undelivered content when the photo is private', async () => {
  await post()
  photoPublic = false
  await runReplyWorker()
  expect(exchange).not.toHaveBeenCalled()
  expect(row).toMatchObject({ withdrawn: true })
})

it('keeps a follow-up attached to a delivered answer in the same public thread', async () => {
  answer = { ...initial, id: crypto.randomUUID() }
  const next = { ...input, answer: answer.id }
  expect((await post(next)).status).toBe(404)
  answer.delivered = true
  answer.event_id = '$other'
  expect((await post(next)).status).toBe(404)
  answer.event_id = initial.event_id
  expect((await post(next)).status).toBe(202)
  expect(personaReplyActivity(row!, 'Create').object).toMatchObject({
    inReplyTo: actor + '/replies/' + answer.id,
  })
  expect((await post()).status).toBe(409)
})

vi.mock('@/lib/server/automation', () => ({
  checkPublication: vi.fn(async () => undefined),
  visiblePosts: async (posts: unknown[]) => posts,
}))
