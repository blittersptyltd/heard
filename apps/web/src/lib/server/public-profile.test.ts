import { expect, it } from 'vitest'
import { resolvePublicPosts } from './public-profile'

const original = {
  event_id: '$post',
  sender: '@alice:local',
  origin_server_ts: 100,
  type: 'au.heard.post',
  content: { body: 'Before', version: 1 },
}
const edit = (id: string, ts: number, body: string, sender = original.sender) => ({
  event_id: id,
  sender,
  origin_server_ts: ts,
  type: 'au.heard.post',
  content: {
    body,
    version: 1,
    'm.new_content': { body, version: 1 },
    'm.relates_to': { rel_type: 'm.replace', event_id: '$post' },
  },
})
it('retains assistant provenance for shares after a manual edit without exposing the agent', () => {
  const via = { agentUserId: '@agent.private:local' }
  const source = { ...original, content: { ...original.content, via } }
  const posts = resolvePublicPosts([edit('$edit', 300, 'After'), source], original.sender)
  expect(posts[0]).toMatchObject({ body: 'After', disclosure: { assistant: true } })
  expect(JSON.stringify(posts)).not.toContain(via.agentUserId)
})

it('public readers see the latest edit once, at the original position', () => {
  const other = {
    ...original,
    event_id: '$newer',
    origin_server_ts: 150,
    content: { body: 'Newer post', version: 1 },
  }
  const posts = resolvePublicPosts(
    [edit('$last', 300, 'After'), other, edit('$earlier', 200, 'Middle'), original],
    original.sender,
  )
  expect(posts.map((post) => post.body)).toEqual(['Newer post', 'After'])
  expect(posts[1]).toMatchObject({ eventId: '$post', ts: 100, editedAt: 300 })
})
it('ignores other authors, invalid content, and edits without a loaded original', () => {
  expect(
    resolvePublicPosts(
      [edit('$forged', 400, 'Forged', '@bob:local'), edit('$empty', 500, ''), original],
      original.sender,
    ),
  ).toEqual([{ eventId: '$post', ts: 100, body: 'Before', images: [], mentions: [] }])
  expect(resolvePublicPosts([edit('$orphan', 600, 'After')], original.sender)).toEqual([])
})

it('preserves public video metadata through edits and rejects encrypted-only video descriptors', () => {
  const video = {
    url: 'mxc://local/video',
    info: { mimetype: 'video/quicktime', size: 1000, duration: 2000 },
    thumbnail: { url: 'mxc://local/poster' },
  }
  const source = { ...original, content: { body: '', videos: [video] } }
  const posts = resolvePublicPosts([source], original.sender)
  expect(posts[0]?.videos).toEqual([
    {
      url: video.url,
      duration: 2000,
      mimetype: 'video/quicktime',
      thumbnailUrl: video.thumbnail.url,
    },
  ])
  expect(
    resolvePublicPosts(
      [
        {
          ...source,
          content: { body: '', videos: [{ ...video, url: undefined, file: { url: video.url } }] },
        },
      ],
      original.sender,
    ),
  ).toEqual([])
})

it('public introduction accepts only owner content without private media keys', async () => {
  const { publicProfileDetails } = await import('./public-profile')
  const event = {
    type: 'au.heard.profile_details',
    sender: '@alice:local',
    content: { version: 1, bio: 'Hello', intro: null },
  }
  expect(publicProfileDetails(event, '@alice:local').bio).toBe('Hello')
  expect(publicProfileDetails({ ...event, sender: '@bob:local' }, '@alice:local').bio).toBe('')
  expect(
    publicProfileDetails(
      {
        ...event,
        content: {
          ...event.content,
          intro: {
            url: 'https://evil.example/a.mp4',
            info: { mimetype: 'video/mp4', size: 1, duration: 1000 },
          },
        },
      },
      '@alice:local',
    ).bio,
  ).toBe('')
})

it('excludes comments and reactions from public post results', () => {
  const comment = {
    ...original,
    event_id: '$comment',
    type: 'm.room.message',
    content: { body: 'Reply', 'm.relates_to': { rel_type: 'm.thread', event_id: '$post' } },
  }
  const reaction = { ...original, event_id: '$reaction', type: 'm.reaction' }
  expect(
    resolvePublicPosts([comment, reaction, original], original.sender).map((post) => post.eventId),
  ).toEqual(['$post'])
})

it('public post links retain the author’s original id and date while public engagement targets its own Matrix event', () => {
  const published = {
    ...original,
    content: { ...original.content, 'au.heard.origin': { id: '$connections', ts: 20 } },
  }
  expect(resolvePublicPosts([published], original.sender)[0]).toMatchObject({
    originalId: '$connections',
    eventId: '$post',
    ts: 20,
  })
  expect(resolvePublicPosts([published], original.sender, false)[0]).not.toHaveProperty(
    'originalId',
  )
})

it('keeps the saved public link card, drops encrypted thumbnails and honors preview removal on edit', () => {
  const card = {
    url: 'https://example.com/story',
    title: 'Original headline',
    description: 'Story summary',
  }
  const image = { url: 'mxc://local/thumb', info: { mimetype: 'image/jpeg' } }
  const source = { ...original, content: { body: card.url, preview: { ...card, image } } }
  expect(resolvePublicPosts([source], original.sender)[0]?.linkPreview).toEqual({
    ...card,
    imageMxc: image.url,
  })
  expect(
    resolvePublicPosts(
      [
        {
          ...source,
          content: {
            body: card.url,
            preview: { ...card, image: { ...image, file: { key: 'private' } } },
          },
        },
      ],
      original.sender,
    )[0]?.linkPreview,
  ).toEqual(card)
  expect(
    resolvePublicPosts([source, edit('$changed', 300, 'Revised')], original.sender)[0]?.linkPreview,
  ).toBeUndefined()
})

it('carries the current author warning and media flag through the public post projection', () => {
  const source = {
    ...original,
    content: { ...original.content, contentWarning: 'Race results', sensitive: true },
  }
  expect(resolvePublicPosts([source], source.sender)[0]).toMatchObject({
    contentWarning: 'Race results',
    sensitive: true,
  })
  const updated = resolvePublicPosts(
    [source, edit('$edited', 200, 'No spoilers')],
    source.sender,
  )[0]
  expect(updated?.contentWarning).toBeUndefined()
  expect(updated?.sensitive).toBeUndefined()
})

it('selects only unencrypted still previews while retaining the full media URL', () => {
  const parse = (thumbnail: object, mimetype = 'image/jpeg') =>
    resolvePublicPosts(
      [
        {
          ...original,
          content: {
            body: 'post',
            images: [{ url: 'mxc://local/full', thumbnail, info: { mimetype } }],
          },
        },
      ],
      original.sender,
    )[0]?.images[0]
  const thumb = { url: 'mxc://local/thumb' }
  expect(parse(thumb)).toMatchObject({ thumbnailUrl: thumb.url, url: 'mxc://local/full' })
  expect(parse({ ...thumb, file: {} })?.thumbnailUrl).toBeUndefined()
  expect(parse(thumb, 'image/gif')?.thumbnailUrl).toBeUndefined()
  expect(parse({ url: 'https://example.test/a' })?.thumbnailUrl).toBeUndefined()
})
