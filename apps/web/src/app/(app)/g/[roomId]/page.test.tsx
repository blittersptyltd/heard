import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import HerdPage, { generateMetadata } from './page'

const { discover, photo, metadata } = vi.hoisted(() => ({
  discover: vi.fn(async () => ({ actor: { room_id: '!rides:example.org' }, profile: {} })),
  photo: vi.fn(async (_room: string, id: string) => (id === '$hidden' ? null : { eventId: id })),
  metadata: vi.fn(() => ({})),
}))
vi.mock('@/lib/server/activitypub/actors', () => ({
  discoverActor: discover,
  herdHandle: () => 'rides',
  discoveryMetadata: metadata,
}))
vi.mock('@/lib/server/activitypub/source', () => ({ publicPhoto: photo }))
vi.mock('@/lib/server/activitypub/store', () => ({ federationEnabled: () => true }))
vi.mock('@/lib/server/activitypub/protocol', () => ({ domain: 'example.org' }))
vi.mock('@/lib/server/public-profile', () => ({
  matrixGet: async () =>
    Response.json({
      chunk: ['$new', '$hidden', '$linked', '$old'].map((event_id) => ({ event_id })),
    }),
}))
vi.mock('../../u/[username]/profile-audience', () => ({
  ProfileAudience: ({ member }: { member: React.ReactNode }) => member,
}))
vi.mock('./member-herd', () => ({ default: () => <h1>Member community</h1> }))
vi.mock('@/components/visitor-profile', () => ({ VisitorProfile: () => null }))

const params = Promise.resolve({ roomId: '!rides%3Aexample.org' })
describe('community page', () => {
  it('can render the member branch before any visitor timeline reads', async () => {
    discover.mockClear()
    const page = await HerdPage({ params, searchParams: Promise.resolve({}) })
    expect(renderToStaticMarkup(page)).toContain('Member community')
    expect(discover).not.toHaveBeenCalled()
  })

  it('checks each unique public candidate and keeps the linked post first', async () => {
    await generateMetadata({ params, searchParams: Promise.resolve({ post: '$linked' }) })
    expect(photo.mock.calls.map(([, id]) => id)).toEqual(['$linked', '$new', '$hidden', '$old'])
    expect(metadata).toHaveBeenCalledWith('rides', '$linked', [
      { eventId: '$linked' },
      { eventId: '$new' },
      { eventId: '$old' },
    ])
  })
})
