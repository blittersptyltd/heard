import { beforeEach, expect, it, vi } from 'vitest'
import {
  federatedNote,
  localPostRef,
  quoteSource,
  readApproval,
  receiveQuoteRequest,
} from './quotes'
import { actorUrl } from './actors'
import { objectId, origin, domain } from './protocol'
import { pilot, type Pilot } from './store'
import { publicPhoto } from './source'
import { authenticate, exchange } from './transport'
import { matrixGet } from '../public-profile'
import { resolvePublicPosts } from '../public-profile'

const blocked = vi.hoisted(() => ({ value: false }))
vi.mock('../supabase-admin', () => ({
  createAdminClient: () => ({
    from() {
      return this
    },
    select() {
      return this
    },
    in() {
      return this
    },
    eq() {
      return this
    },
    limit() {
      return this
    },
    maybeSingle() {
      return this
    },
    throwOnError() {
      return { data: blocked.value ? { actor: 'blocked' } : null }
    },
  }),
}))
vi.mock('./store', () => ({
  pilot: vi.fn(),
  signingKey: async () => 'test-only',
  scopeOf: (p: Pilot) => p,
  registerActor: vi.fn(),
}))
vi.mock('./source', () => ({ publicPhoto: vi.fn() }))
vi.mock('../public-profile', async (original) => ({
  ...(await original<typeof import('../public-profile')>()),
  matrixGet: vi.fn(),
}))
vi.mock('./transport', async (original) => ({
  ...(await original<typeof import('./transport')>()),
  authenticate: vi.fn(),
  exchange: vi.fn(),
}))

const original = {
  eventId: '$photo',
  author: '@alex:' + domain,
  ts: 1,
  images: [],
  mentions: [],
  body: 'Original photo',
  allowQuotes: true,
}
const ref = { actor: 'alex', event: original.eventId }
const account: Pilot = {
  username: 'alex',
  kind: 'Person',
  room_id: '!public',
  enabled: true,
  signing_key: null,
  enabled_at: '2026-01-01',
}
const quote = { ...original, eventId: '$quote', quote: ref, body: 'A different perspective' }
const author = actorUrl('alex'),
  writer = actorUrl('brad')
beforeEach(() => {
  vi.resetAllMocks()
  blocked.value = false
  vi.mocked(pilot).mockResolvedValue(account)
  vi.mocked(publicPhoto).mockResolvedValue(original)
  vi.mocked(matrixGet).mockResolvedValue(new Response(null, { status: 404 }))
})

it('serializes a separate Note and its dereferenceable original-author stamp', async () => {
  const obj = await federatedNote(quote, writer, origin + '/u/brad')
  if (!('quoteAuthorization' in obj) || !obj.quoteAuthorization) throw Error('Missing permission')
  expect(obj.id).toBe(objectId('$quote', writer))
  expect(obj.content).toContain('A different perspective')
  expect(obj.content).not.toContain(original.body)
  expect(obj.quote).toBe(objectId('$photo', author))
  const stamp = await readApproval(new Request(obj.quoteAuthorization), 'alex', account)
  expect(stamp).toMatchObject({
    type: 'QuoteAuthorization',
    attributedTo: author,
    interactingObject: obj.id,
    interactionTarget: obj.quote,
  })
  expect(
    await readApproval(
      new Request(obj.quoteAuthorization.replace('%2524quote', '%2524another')),
      'alex',
      account,
    ),
  ).toBeNull()
  vi.mocked(publicPhoto).mockResolvedValue(null)
  expect(await readApproval(new Request(obj.quoteAuthorization), 'alex', account)).toBeNull()
  expect(await federatedNote(quote, writer)).toMatchObject({
    quote: { type: 'Tombstone' },
    content: '<p>A different perspective</p>',
  })
})

it('requires opt-in for other people and denies removed, blocked and banned originals', async () => {
  vi.mocked(publicPhoto).mockResolvedValue({ ...original, allowQuotes: undefined })
  expect(await quoteSource(ref, writer)).toBeNull()
  expect(await quoteSource(ref, author)).toBeTruthy()
  vi.mocked(publicPhoto).mockResolvedValue(original)
  blocked.value = true
  expect(await quoteSource(ref, writer)).toBeNull()
  blocked.value = false
  vi.mocked(matrixGet).mockResolvedValue(Response.json({ membership: 'ban' }))
  expect(await quoteSource(ref, writer)).toBeNull()
  vi.mocked(matrixGet).mockResolvedValue(new Response(null, { status: 503 }))
  await expect(quoteSource(ref, writer)).rejects.toThrow('Matrix membership unavailable')
  vi.mocked(publicPhoto).mockResolvedValue(null)
  expect(await quoteSource(ref, author)).toBeNull()
  expect(localPostRef(author + '/posts/%broken')).toBeUndefined()
})

it('authenticates Mastodon requests, issues Accept or Reject and binds the stamp to the instrument', async () => {
  const remote = 'https://social.example/users/brad'
  const instrument = remote + '/statuses/2'
  const inbox = remote + '/inbox'
  const value = {
    type: 'QuoteRequest',
    id: remote + '/quote_requests/1',
    actor: remote,
    object: objectId('$photo', author),
    instrument: {
      type: 'Note',
      id: instrument,
      attributedTo: remote,
      quote: objectId('$photo', author),
    },
  }
  vi.mocked(authenticate).mockResolvedValue(inbox)
  const receive = () =>
    receiveQuoteRequest(
      new Request(author + '/inbox'),
      Buffer.from(JSON.stringify(value)),
      value,
      'alex',
      account,
    )
  await receive()
  expect(authenticate).toHaveBeenCalledOnce()
  const response = vi.mocked(exchange).mock.calls[0]![2] as { result: string; type: string }
  expect(response.type).toBe('Accept')
  expect(await readApproval(new Request(response.result), 'alex', account)).toMatchObject({
    interactingObject: instrument,
  })
  value.instrument.quote = objectId('$different', author)
  await expect(receive()).rejects.toThrow('Mismatched quote instrument')
  expect(exchange).toHaveBeenCalledTimes(1)
  vi.mocked(publicPhoto).mockResolvedValue({ ...original, allowQuotes: false })
  await receive()
  expect(exchange).toHaveBeenLastCalledWith(
    inbox,
    'test-only',
    expect.objectContaining({ type: 'Reject' }),
    author,
  )
  expect(await readApproval(new Request(response.result), 'alex', account)).toBeNull()
  vi.mocked(authenticate).mockRejectedValue(Error('Invalid signature'))
  await expect(receive()).rejects.toThrow()
  expect(exchange).toHaveBeenCalledTimes(2)
})

it('takes the quote reference from the original and settings from the latest valid author edit', () => {
  const root = {
    type: 'au.heard.post',
    sender: original.author,
    event_id: '$r',
    origin_server_ts: 1,
    content: { version: 1, body: 'My take', quote: ref, allowQuotes: true },
  }
  const edit = {
    ...root,
    event_id: '$e',
    origin_server_ts: 2,
    content: {
      'm.relates_to': { rel_type: 'm.replace', event_id: '$r' },
      'm.new_content': {
        body: 'Edited',
        allowQuotes: false,
        quote: { actor: 'other', event: '$other' },
      },
    },
  }
  expect(resolvePublicPosts([root, edit], original.author)[0]).toMatchObject({
    body: 'Edited',
    quote: ref,
    allowQuotes: false,
  })
})

it('federates author warnings on People and Community Notes and protects quoted originals independently', async () => {
  for (const actor of [author, actorUrl('herd.racing')]) {
    const marked = { ...original, contentWarning: 'Race results' }
    expect(await federatedNote(marked, actor, undefined, author)).toMatchObject({
      summary: 'Race results',
      sensitive: true,
      attributedTo: author,
      content: '<p>Original photo</p>',
    })
    const media = await federatedNote({ ...original, sensitive: true }, actor)
    expect(media.sensitive).toBe(true)
    expect(media).not.toHaveProperty('summary')
    vi.mocked(publicPhoto).mockResolvedValue(marked)
    const quoted = await federatedNote(quote, writer)
    expect(quoted).not.toHaveProperty('summary')
    expect(quoted.content).not.toContain(marked.body)
    expect(quoted).toMatchObject({ quote: objectId(marked.eventId, author) })
  }
})
