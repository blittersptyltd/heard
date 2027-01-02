import { generateKeyPairSync } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptance, actor, finger, identity, note, owner, publication } from './protocol'
import { subscription } from './inbox'
import { authenticate, signedHeaders } from './transport'
import { changes, changedPost, publicPhoto } from './source'
import { matrixGet } from '../public-profile'
vi.mock('../public-profile', async (original) => ({
  ...(await original<typeof import('../public-profile')>()),
  matrixGet: vi.fn(),
}))

const follower = 'https://independent.example/users/reader'
const follow = { type: 'Follow', id: follower + '/follows/1', actor: follower, object: actor }
const bytes = Buffer.from(JSON.stringify(follow))
const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
})
const actorDoc = {
  id: follower,
  inbox: follower + '/inbox',
  publicKey: { id: follower + '#main-key', owner: follower, publicKeyPem: keys.publicKey },
}
const req = () =>
  new Request(actor + '/inbox', {
    method: 'POST',
    headers: signedHeaders(
      new URL(actor + '/inbox'),
      keys.privateKey,
      bytes,
      actorDoc.publicKey.id,
    ),
    body: bytes,
  })
describe('outbound link previews', () => {
  const post = { eventId: '$article', ts: 100, images: [], mentions: [] }
  it('publishes actual links for remote cards without attaching the cached preview image', () => {
    const url = 'https://example.org/story?a=1&b=2'
    const linkPreview = { url, title: 'Story', description: '', imageMxc: 'mxc://heardme.app/img' }
    const object = note({ ...post, body: 'Read <this> & share\n(' + url + ').', linkPreview })
    expect(object.attachment).toEqual([])
    expect(object.content).toBe(
      '<p>Read &lt;this&gt; &amp; share<br>(<a href="https://example.org/story?a=1&amp;b=2">https://example.org/story?a=1&amp;b=2</a>).</p>',
    )
  })
  it('follows the current text on edits and keeps links in order without a saved card', () => {
    const object = note({
      ...post,
      editedAt: 200,
      body: 'http://a.example/X_(Y) https://b.example/',
    })
    expect(object.content).toBe(
      '<p><a href="http://a.example/X_(Y)">http://a.example/X_(Y)</a> <a href="https://b.example/">https://b.example/</a></p>',
    )
  })
  it('keeps markup, non-web schemes and credential URLs as text', () => {
    const body = 'javascript:foo https://user:pass@example.org <img> https://a.example/" title="bad'
    expect(note({ ...post, body }).content).toBe(
      '<p>javascript:foo https://user:pass@example.org &lt;img&gt; <a href="https://a.example/">https://a.example/</a>" title="bad</p>',
    )
  })
})

describe('Mastodon discovery and subscriptions', () => {
  it('discovers a Service with a public profile, inbox and RSA key', () => {
    expect(finger().links[0].href).toBe(actor)
    expect(finger().links[1].href).toBe('https://heardme.app/u/ai.summerhamilton')
    const service = identity(
      {
        userId: owner,
        displayName: 'Summer Hamilton',
        avatarUrl: 'mxc://heardme.app/avatar',
        posts: [],
        roomId: '!room',
      },
      keys.publicKey,
    )
    expect(service).toMatchObject({
      type: 'Service',
      preferredUsername: 'ai.summerhamilton',
      inbox: actor + '/inbox',
      publicKey: { owner: actor },
    })
  })
  it('accepts a signed follow and its matching Undo', async () => {
    expect(
      await authenticate(req(), bytes, follower, keys.privateKey, async () =>
        Buffer.from(JSON.stringify(actorDoc)),
      ),
    ).toBe(actorDoc.inbox)
    expect(subscription(follow)).toEqual({ actorId: follower, followId: follow.id, isUndo: false })
    expect(acceptance(follow.id, follower).object).toEqual(follow)
    expect(
      subscription({ type: 'Undo', id: follower + '/undo', actor: follower, object: follow })
        .isUndo,
    ).toBe(true)
  })
  it('reuses only public keys within a fixed lifetime and checks each signature', async () => {
    const get = vi.fn(async () => Buffer.from(JSON.stringify(actorDoc)))
    const check = (request = req(), body = bytes) =>
      authenticate(request, body, follower, keys.privateKey, get, actor, true)
    vi.useFakeTimers()
    try {
      await check()
      vi.advanceTimersByTime(110_000)
      await check()
      await expect(check(req(), Buffer.from('{}'))).rejects.toThrow('digest')
      expect(get).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(11_000)
      await check()
      expect(get).toHaveBeenCalledTimes(2)
      const bad = req()
      bad.headers.set('content-type', 'text/plain')
      await expect(check(bad)).rejects.toThrow('Invalid signature')
      expect(get).toHaveBeenCalledTimes(3)
      await check()
      expect(get).toHaveBeenCalledTimes(4)
      // An unrelated subscription verification always resolves the actor live.
      await authenticate(req(), bytes, follower, keys.privateKey, get)
      expect(get).toHaveBeenCalledTimes(5)
    } finally {
      vi.useRealTimers()
    }
  })
  it('shares a pending actor read, checks signatures independently and clears failures', async () => {
    const get = vi.fn(async () => Buffer.from(JSON.stringify(actorDoc)))
    const check = (request = req(), reuse = true) =>
      authenticate(request, bytes, follower, keys.privateKey, get, actor, reuse)
    // Start without a cached key even when running in a shuffled order.
    await check(req(), false)
    get.mockClear().mockRejectedValueOnce(new Error('lookup failed'))
    const failed = await Promise.allSettled([check(), check()])
    expect(failed.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(get).toHaveBeenCalledTimes(1)
    const bad = req()
    bad.headers.set('content-type', 'text/plain')
    const results = await Promise.allSettled([check(bad), check(), check(req(), false)])
    expect(results).toMatchObject([
      { status: 'rejected', reason: { message: 'Invalid signature' } },
      { status: 'fulfilled', value: actorDoc.inbox },
      { status: 'fulfilled', value: actorDoc.inbox },
    ])
    // One discussion lookup, plus a separate live subscription lookup.
    expect(get).toHaveBeenCalledTimes(3)
    await check(req(), false)
  })
  it.each([true, false])(
    'replays the 84s and 126s peer deliveries with early refresh %s',
    async (enabled) => {
      vi.useFakeTimers()
      vi.stubEnv('HEARD_LOCAL_ONLY', '0')
      vi.stubEnv('HEARD_DIRECT_PEERS', enabled ? 'independent.example' : '')
      try {
        let delay = 0
        const get = vi.fn(async () => {
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
          return Buffer.from(JSON.stringify(actorDoc))
        })
        const check = (reuse = true) =>
          authenticate(req(), bytes, follower, keys.privateKey, get, actor, reuse)
        await check(false)
        get.mockClear()
        await check()
        delay = 825
        await vi.advanceTimersByTimeAsync(84000)
        const hits = Promise.all([check(), check()])
        await vi.advanceTimersByTimeAsync(0)
        expect(await hits).toEqual([actorDoc.inbox, actorDoc.inbox])
        expect(get).toHaveBeenCalledTimes(enabled ? 2 : 1)
        await vi.advanceTimersByTimeAsync(42000)
        const start = Date.now()
        const latency = check().then(() => Date.now() - start)
        await vi.advanceTimersByTimeAsync(825)
        expect(await latency).toBe(enabled ? 0 : 825)
        expect(get).toHaveBeenCalledTimes(2)
      } finally {
        vi.useRealTimers()
        vi.unstubAllEnvs()
      }
    },
  )
  it('never extends a verified key when a background refresh fails', async () => {
    vi.useFakeTimers()
    vi.stubEnv('HEARD_LOCAL_ONLY', '0')
    vi.stubEnv('HEARD_DIRECT_PEERS', 'independent.example')
    try {
      const get = vi.fn(async () => Buffer.from(JSON.stringify(actorDoc)))
      const check = (reuse = true) =>
        authenticate(req(), bytes, follower, keys.privateKey, get, actor, reuse)
      await check(false)
      get.mockClear()
      await check()
      get.mockRejectedValue(new Error('offline'))
      await vi.advanceTimersByTimeAsync(61000)
      await check()
      await check()
      expect(get).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(59000)
      await expect(check()).rejects.toThrow('offline')
      expect(get).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
      vi.unstubAllEnvs()
    }
  })
  it('refreshes a rotated key with the same ID and never falls back to the old key', async () => {
    const rotated = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
      publicKeyEncoding: { format: 'pem', type: 'spki' },
    })
    const doc = {
      ...actorDoc,
      publicKey: { ...actorDoc.publicKey, publicKeyPem: rotated.publicKey },
    }
    const get = vi.fn(async () => Buffer.from(JSON.stringify(doc)))
    get.mockResolvedValueOnce(Buffer.from(JSON.stringify(actorDoc)))
    const local = actor + '-second'
    const check = (key: string) => {
      const url = new URL(local + '/inbox')
      const headers = signedHeaders(url, key, bytes, actorDoc.publicKey.id)
      return authenticate(
        new Request(url, { method: 'POST', headers, body: bytes }),
        bytes,
        follower,
        keys.privateKey,
        get,
        local,
        true,
      )
    }
    await check(keys.privateKey)
    await check(rotated.privateKey)
    await check(rotated.privateKey)
    expect(get).toHaveBeenCalledTimes(2)
    await expect(check(keys.privateKey)).rejects.toThrow('Invalid signature')
    expect(get).toHaveBeenCalledTimes(3)
  })
  it('requires a signed, fresh body and a key owned by the sending actor', async () => {
    const get = vi.fn(async () => Buffer.from(JSON.stringify(actorDoc)))
    await expect(
      authenticate(req(), Buffer.from('{}'), follower, keys.privateKey, get),
    ).rejects.toThrow()
    const stale = req()
    stale.headers.set('date', new Date(0).toUTCString())
    await expect(authenticate(stale, bytes, follower, keys.privateKey, get)).rejects.toThrow()
    expect(get).not.toHaveBeenCalled()
    await expect(
      authenticate(req(), bytes, follower, keys.privateKey, async () =>
        Buffer.from(
          JSON.stringify({ ...actorDoc, publicKey: { ...actorDoc.publicKey, owner: actor } }),
        ),
      ),
    ).rejects.toThrow()
    expect(() => subscription({ ...follow, object: actor + '/private' })).toThrow()
  })
})

const state = (type: string, content: Record<string, unknown>) => ({
  type,
  state_key: '',
  sender: owner,
  content,
})
const everyone = [
  state('au.heard.group', { kind: 'profile', audience: 'everyone' }),
  state('m.room.join_rules', { join_rule: 'public' }),
  state('m.room.history_visibility', { history_visibility: 'world_readable' }),
]
const original = {
  type: 'au.heard.post',
  event_id: '$photo',
  origin_server_ts: 100,
  sender: owner,
  content: {
    body: 'Sunset <on> Bondi',
    images: [
      {
        url: 'mxc://heardme.app/bondi',
        description: 'Waves at sunset',
        info: { mimetype: 'image/jpeg' },
      },
    ],
  },
}
function matrix(...answers: unknown[]) {
  for (const value of answers) vi.mocked(matrixGet).mockResolvedValueOnce(Response.json(value))
}
describe('publication from the opted-in Everyone room', () => {
  beforeEach(() => vi.mocked(matrixGet).mockReset())
  it('publishes the caption and image once under stable object and activity IDs on retry', async () => {
    matrix(everyone, original, { chunk: [] }, everyone, original, { chunk: [] })
    const photo = await publicPhoto('!public', '$photo', 50)
    const first = publication('Create', '$photo', '', note(photo!))
    const retry = publication(
      'Create',
      '$photo',
      '',
      note((await publicPhoto('!public', '$photo', 50))!),
    )
    expect(retry).toEqual(first)
    expect(first.object).toMatchObject({
      content: '<p>Sunset &lt;on&gt; Bondi</p>',
      attachment: [{ mediaType: 'image/jpeg', name: 'Waves at sunset' }],
    })
    expect(first.object).toHaveProperty('attributedTo', actor)
  })
  it('rechecks room, owner, publication time and redaction before every delivery', async () => {
    for (const room of [
      everyone.slice(1),
      [...everyone, state('m.room.encryption', {})],
      [state('au.heard.group', { kind: 'profile', audience: 'connections' }), ...everyone.slice(1)],
    ]) {
      matrix(room)
      expect(await publicPhoto('!room', '$photo', 50)).toBeNull()
    }
    for (const event of [
      { ...original, sender: '@other:heardme.app' },
      { ...original, origin_server_ts: 49 },
      { ...original, content: {} },
    ]) {
      matrix(everyone, event)
      expect(await publicPhoto('!room', '$photo', 50)).toBeNull()
    }
  })
  it('uses a forward cursor and the current owner edit for the original object', async () => {
    const edit = {
      ...original,
      event_id: '$edit',
      origin_server_ts: 200,
      content: {
        'm.relates_to': { rel_type: 'm.replace', event_id: '$photo' },
        'm.new_content': { ...original.content, body: 'Updated caption' },
      },
    }
    matrix({ start: '10', end: '11', chunk: [edit] }, everyone, original, { chunk: [edit] })
    const page = await changes('!room', '10')
    expect(vi.mocked(matrixGet).mock.calls[0][0]).toContain('dir=f')
    expect(changedPost(page.chunk[0])).toBe('$photo')
    expect(await publicPhoto('!room', '$photo', 50)).toMatchObject({
      eventId: '$photo',
      body: 'Updated caption',
    })
    expect(vi.mocked(matrixGet).mock.calls.at(-1)?.[0]).toMatch(
      /^\/_matrix\/client\/v1\/rooms\/.+\/relations\//,
    )
  })
})

it('looks up the mention handle on the remote actor and validates its delivery inbox', async () => {
  const { replyRecipient } = await import('./transport')
  const id = 'https://social.example/ap/users/123'
  const doc = { id, preferredUsername: 'brad', inbox: 'https://social.example/inbox' }
  const fetchActor = vi.fn().mockResolvedValue(Buffer.from(JSON.stringify(doc)))
  await expect(replyRecipient(id, 'key', fetchActor)).resolves.toEqual({
    recipient_name: '@brad@social.example',
    inbox: doc.inbox,
  })
  fetchActor.mockResolvedValue(
    Buffer.from(JSON.stringify({ ...doc, inbox: 'https://other.example/inbox' })),
  )
  await expect(replyRecipient(id, 'key', fetchActor)).rejects.toThrow()
})

describe('public People and Community actors', () => {
  it('addresses a second person with their own key, URLs and historical public text', async () => {
    const { actorDocument, actorUrl, webfinger } = await import('./actors')
    const a = { username: 'charles', kind: 'Person' as const, room_id: '!charles' }
    const url = actorUrl(a.username)
    const person = '@charles:heardme.app'
    const state = everyone.map((e) => ({ ...e, sender: person }))
    const post = { ...original, sender: person, content: { body: 'Public text' } }
    vi.mocked(matrixGet).mockReset()
    matrix(state, { state, event: post }, { chunk: [] })
    const result = await publicPhoto(a.room_id, post.event_id, 0, a)
    expect(matrixGet).toHaveBeenCalledTimes(3)
    expect(note(result!, url, 'https://heardme.app/u/charles')).toMatchObject({
      attributedTo: url,
      attachment: [],
      content: '<p>Public text</p>',
    })
    expect(webfinger('charles', 'https://heardme.app/u/charles').subject).toBe(
      'acct:charles@heardme.app',
    )
    expect(
      actorDocument(
        a,
        { userId: person, roomId: a.room_id, displayName: 'Charles', avatarUrl: null, posts: [] },
        keys.publicKey,
      ),
    ).toMatchObject({ id: url, type: 'Person', publicKey: { id: url + '#main-key', owner: url } })
    matrix(state, { state }, post, { chunk: [] })
    expect(await publicPhoto(a.room_id, post.event_id, 0, a)).toEqual(result)
    for (const event of [
      { ...post, content: {} },
      { ...post, event_id: '$other' },
      { ...post, sender: owner },
    ]) {
      matrix(state, { state, event })
      expect(await publicPhoto(a.room_id, post.event_id, 0, a)).toBeNull()
    }
    matrix(state, {
      event: post,
      state: state.filter((e) => e.type !== 'm.room.history_visibility'),
    })
    expect(await publicPhoto(a.room_id, post.event_id, 0, a)).toBeNull()
    matrix([...state, { type: 'm.room.encryption', state_key: '', sender: person, content: {} }])
    expect(await publicPhoto(a.room_id, post.event_id, 0, a)).toBeNull()
  })
  it('keeps the public member as author when a Community distributes the original', async () => {
    const { groupAnnounce, localMember } = await import('./group-post')
    const { actorUrl, herdHandle } = await import('./actors')
    const herd = { username: herdHandle('!bikes'), kind: 'Group' as const, room_id: '!bikes' }
    const url = actorUrl(herd.username)
    const member = actorUrl('charles')
    const activity = groupAnnounce(herd, '$post')
    const original = note(
      { eventId: '$post', ts: 900, body: 'Trail photos', mentions: [], images: [] },
      url,
      'https://heardme.app/g/!bikes',
      member,
    )
    expect(activity).toMatchObject({ actor: url, type: 'Announce', object: original.id })
    expect(original).toMatchObject({ attributedTo: member, audience: url })
    expect(localMember('@charles:elsewhere.example')).toBeNull()
  })
})

it('rechecks the public discussion on every read and respects redactions and paginated edits', async () => {
  const a = { username: owner.slice(1).split(':')[0], kind: 'Person' as const, room_id: '!profile' }
  const read = () => publicPhoto(a.room_id, original.event_id, 0, a, 'discussion')
  vi.mocked(matrixGet).mockReset()
  const edit = {
    ...original,
    event_id: '$edit',
    origin_server_ts: 300,
    content: {
      'm.relates_to': { rel_type: 'm.replace', event_id: original.event_id },
      'm.new_content': { ...original.content, body: 'Edited' },
    },
  }
  matrix(
    everyone,
    { state: everyone, event: original },
    { chunk: [], next_batch: 'page2' },
    { chunk: [edit] },
  )
  expect((await read())?.body).toBe('Edited')
  expect(vi.mocked(matrixGet).mock.calls.at(-1)?.[0]).toContain('from=page2')
  for (const context of [
    { state: [], event: original },
    { state: everyone, event: { ...original, content: {} } },
  ]) {
    matrix(everyone, context, { chunk: [], next_batch: 'never' })
    expect(await read()).toBeNull()
  }
  vi.mocked(matrixGet).mockClear()
  matrix([...everyone, state('m.room.encryption', {})])
  expect(await read()).toBeNull()
  expect(matrixGet).toHaveBeenCalledTimes(1)
})
