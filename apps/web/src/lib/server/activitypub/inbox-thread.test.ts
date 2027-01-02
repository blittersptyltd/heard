import { beforeEach, expect, it, vi } from 'vitest'
import { receive } from './inbox'
import { actor, context, origin, username } from './protocol'

const { verify, readAnswer, readComment, photo, rpc } = vi.hoisted(() => ({
  verify: vi.fn(),
  readAnswer: vi.fn(),
  readComment: vi.fn(),
  photo: vi.fn(),
  rpc: vi.fn(),
}))
vi.mock('./store', () => ({
  pilot: async (name: string) => ({
    enabled: true,
    username: name,
    room_id: '!room',
    kind: 'Person',
  }),
}))
vi.mock('./subscriptions', () => ({
  inboxVerifier: () => verify,
  receiveSubscription: async () => false,
}))
vi.mock('./source', () => ({ publicPhoto: photo }))
vi.mock('./persona-replies', () => ({ publicReply: readAnswer }))
vi.mock('./comments', () => ({ publicComment: readComment }))
vi.mock('../supabase-admin', () => ({
  createAdminClient: () => ({
    rpc,
    from: () => ({ upsert: () => ({ throwOnError: async () => ({}) }) }),
  }),
}))
const remote = 'https://social.example/users/reader'
const parent = actor + '/replies/91d166e7-ccbb-4d8c-99a8-a2d6a24967f3'
function send(target = parent, to = context + '#Public') {
  const id = remote + '/statuses/34'
  const object = {
    type: 'Note',
    id,
    inReplyTo: target,
    to,
    attributedTo: remote,
    content: '<p>Another reply</p>',
    published: '2026-01-01T01:00:00Z',
  }
  return receive(
    new Request(actor + '/inbox', {
      method: 'POST',
      body: JSON.stringify({ type: 'Create', id: id + '#activity', actor: remote, object }),
    }),
  )
}
beforeEach(() => {
  vi.resetAllMocks()
  rpc.mockResolvedValue({})
  photo.mockResolvedValue({ author: '@' + username + ':heardme.app' })
  readAnswer.mockResolvedValue({ event_id: '$root' })
})
it('verifies a delivery before resolving the answer and persists its exact parent', async () => {
  expect((await send()).status).toBe(202)
  expect(verify).toHaveBeenCalledWith(remote, true)
  expect(verify.mock.invocationCallOrder[0]!).toBeLessThan(readAnswer.mock.invocationCallOrder[0]!)
  expect(rpc).toHaveBeenCalledWith(
    'activitypub_interact_nested',
    expect.objectContaining({ p_parent: parent, p_event: '$root', p_body: 'Another reply' }),
  )
})
it('accepts a reply addressed to the local comment writer only for their own public comment', async () => {
  const url = origin + '/ap/sam/comments/%24other'
  readComment.mockResolvedValue({ member: 'sam', root: '$root', object: { id: url } })
  await send(url)
  expect(rpc).not.toHaveBeenCalled()
  readComment.mockResolvedValue({ member: username, root: '$root', object: { id: url } })
  await send(url)
  expect(rpc).toHaveBeenCalledWith(
    'activitypub_interact_nested',
    expect.objectContaining({ p_parent: url, p_event: '$root' }),
  )
})
it('ignores unavailable parents, hidden roots and private notes', async () => {
  readAnswer.mockResolvedValueOnce(null)
  await send()
  photo.mockResolvedValueOnce(null)
  await send()
  await send(parent, actor)
  await send(origin + '/ap/someone/replies/123')
  expect(rpc).not.toHaveBeenCalled()
})
it('does not resolve any parent if the signature check fails', async () => {
  verify.mockRejectedValueOnce(new Error('invalid signature'))
  await expect(send()).rejects.toThrow('invalid signature')
  expect(readAnswer).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})
