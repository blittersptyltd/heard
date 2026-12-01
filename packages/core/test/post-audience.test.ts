import { describe, expect, it, vi } from 'vitest'
import {
  HeardClient,
  changePostAudience,
  deletePost,
  linkedConnectionsPost,
  loadConnectionsActivity,
  comment,
  comments,
  createPost,
  editPost,
  feed,
  getPublicProfileRoom,
  profilePostEditions,
  reactions,
  roomPosts,
  setProfilePublic,
  toggleReaction,
  uploadAttachment,
  type HeardPost,
} from '../src/index.js'

const url = process.env.HEARD_HOMESERVER_URL ?? 'http://localhost:6167'
const opts = { homeserverUrl: url, cryptoStore: 'memory' as const, logLevel: 'silent' as const }
const password = process.env.HEARD_SEED_PASSWORD ?? 'heard-local-pass'
const available = await fetch(url + '/_matrix/client/versions')
  .then((r) => r.ok)
  .catch(() => false)

it('merges editions only within one author and only attaches a locally readable private thread', () => {
  const source = {
    author: '@alice:test',
    roomId: '!private',
    eventId: '$one',
    wasEncrypted: true,
  } as HeardPost
  const publication = {
    ...source,
    roomId: '!public',
    eventId: '$two',
    originalId: '$one',
    wasEncrypted: false,
  }
  expect(profilePostEditions([publication])).toEqual([publication])
  expect(profilePostEditions([source, publication, publication])).toEqual([
    { ...publication, connectionsThread: { roomId: '!private', eventId: '$one' } },
  ])
  expect(profilePostEditions([source, { ...publication, author: '@other:test' }])).toHaveLength(2)
})

describe.skipIf(!available)('Matrix profile post audience changes', () => {
  it('preserves the original link and isolates earlier engagement across a round trip', async () => {
    const author = new HeardClient(opts)
    const visitor = new HeardClient(opts)
    const connection = new HeardClient(opts)
    try {
      await Promise.all([
        author.login({ username: 'alice', password }),
        visitor.login({ username: 'bob', password }),
        connection.login({ username: 'agent-1', password }),
      ])
      const client = author.matrix
      const privateId = await author.ensureProfileRoom('Alice')
      await setProfilePublic(client, true, 'Alice')
      const pub = getPublicProfileRoom(client)!
      const priv = client.getRoom(privateId)!
      if (priv.getMember(connection.userId)?.membership !== 'join') {
        await client.invite(privateId, connection.userId)
        await connection.join(privateId)
      }
      await author.waitForMember(privateId, connection.userId)
      const image = await uploadAttachment(client, priv, {
        blob: new Blob(['test'], { type: 'image/png' }),
        mimetype: 'image/png',
      })
      const warnings = { contentWarning: 'Race results', sensitive: true }
      const id = await createPost(
        client,
        privateId,
        'Author’s post',
        [image],
        undefined,
        [],
        [],
        warnings,
      )
      await comment(connection.matrix, privateId, id, 'Private reply')
      await toggleReaction(connection.matrix, privateId, id, '❤️')
      const source = await vi.waitUntil(() => roomPosts(priv).find((p) => p.eventId === id))
      await expect(changePostAudience(visitor.matrix, source, 'everyone')).rejects.toThrow(/author/)
      await changePostAudience(client, source, 'everyone')
      await changePostAudience(client, source, 'everyone')
      const publication = await vi.waitUntil(() => roomPosts(pub).find((p) => p.originalId === id))
      expect(publication).toMatchObject(warnings)
      expect(publication.ts).toBe(source.ts)
      expect(publication.images[0]?.url).toMatch(/^mxc:/)
      expect(publication.images[0]?.file).toBeUndefined()
      expect(
        JSON.stringify(await client.fetchRoomEvent(pub.roomId, publication.eventId)),
      ).not.toContain(image.file!.key.k)
      expect(feed(client).filter((p) => p.eventId === id || p.originalId === id)).toHaveLength(1)
      await vi.waitFor(() =>
        expect(
          comments(priv, id).some(
            (c) => c.body === 'Private reply' && c.sender === connection.userId,
          ),
        ).toBe(true),
      )
      expect(reactions(priv, id, connection.userId)[0]?.mine).toBe(true)
      expect(reactions(priv, id, author.userId)[0]?.count).toBe(1)
      expect(comments(pub, publication.eventId)).toEqual([])
      expect(reactions(pub, publication.eventId, author.userId)).toEqual([])
      await expect(visitor.matrix.fetchRoomEvent(privateId, id)).rejects.toThrow()
      const published = await visitor.matrix.fetchRoomEvent(pub.roomId, publication.eventId)
      expect(published.content?.body).toBe(source.body)
      const edit = await editPost(client, publication, 'Updated publicly', publication.images)
      // Use the older feed item to change only quoting; preserve the newer caption and photo.
      await expect(
        changePostAudience(visitor.matrix, publication, 'everyone', undefined, true),
      ).rejects.toThrow(/author/)
      await changePostAudience(client, publication, 'everyone', undefined, true)
      await vi.waitFor(() =>
        expect(roomPosts(pub).find((p) => p.eventId === publication.eventId)).toMatchObject({
          originalId: id,
          allowQuotes: true,
          body: 'Updated publicly',
          images: publication.images,
        }),
      )
      await changePostAudience(client, publication, 'everyone', undefined, false)
      await vi.waitFor(() =>
        expect(
          roomPosts(pub).find((p) => p.eventId === publication.eventId)?.allowQuotes,
        ).toBeUndefined(),
      )
      const redact = client.redactEvent.bind(client)
      const interrupted = vi
        .spyOn(client, 'redactEvent')
        .mockImplementation(async (...args: Parameters<typeof redact>) => {
          if (args[1] === publication.eventId) throw Error('Interrupted after redacting edits')
          return redact(...args)
        })
      await expect(changePostAudience(client, publication, 'connections')).rejects.toThrow(
        'Interrupted',
      )
      interrupted.mockRestore()
      await changePostAudience(client, publication, 'connections')
      await vi.waitFor(() => expect(roomPosts(pub).some((p) => p.originalId === id)).toBe(false))
      await vi.waitFor(() =>
        expect(roomPosts(priv).find((p) => p.eventId === id)).toMatchObject({
          body: 'Updated publicly',
          ...warnings,
        }),
      )
      expect(
        (await visitor.matrix.fetchRoomEvent(pub.roomId, publication.eventId)).content,
      ).toEqual({})
      expect((await visitor.matrix.fetchRoomEvent(pub.roomId, edit)).content).toEqual({})
      expect(comments(priv, id).map((c) => c.body)).toContain('Private reply')
      // A post born public keeps its initial link when moved into the encrypted room and back.
      await loadConnectionsActivity(client, priv, author.userId, id)
      expect((await linkedConnectionsPost(client, privateId, author.userId, id))?.body).toBe(
        'Updated publicly',
      )
      expect(await linkedConnectionsPost(visitor.matrix, privateId, author.userId, id)).toBeNull()
      const publicId = await createPost(client, pub.roomId, 'Initially public')
      const publicSource = await vi.waitUntil(() =>
        roomPosts(pub).find((p) => p.eventId === publicId),
      )
      const privateEvent = await changePostAudience(client, publicSource, 'connections')
      const privateEdition = await vi.waitUntil(() =>
        roomPosts(priv).find((p) => p.eventId === privateEvent),
      )
      expect(privateEdition.originalId).toBe(publicId)
      expect(privateEdition.wasEncrypted).toBe(true)
      expect((await visitor.matrix.fetchRoomEvent(pub.roomId, publicId)).content).toEqual({})
      const publicAgain = await changePostAudience(
        client,
        privateEdition,
        'everyone',
        undefined,
        true,
      )
      const restored = await vi.waitUntil(() =>
        roomPosts(pub).find((p) => p.eventId === publicAgain),
      )
      expect(restored.originalId).toBe(publicId)
      expect(restored.allowQuotes).toBe(true)
      await deletePost(client, restored)
      await vi.waitFor(() =>
        expect(
          feed(client).filter((p) => p.originalId === publicId || p.eventId === publicId),
        ).toHaveLength(0),
      )
    } finally {
      await connection.matrix.leave(author.profileRoomId!).catch(() => undefined)
      await Promise.allSettled([author.logout(), visitor.logout(), connection.logout()])
    }
  }, 120_000)
})
