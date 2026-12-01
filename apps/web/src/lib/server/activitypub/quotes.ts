import 'server-only'
import { createHmac } from 'node:crypto'
import { postQuote, type PostQuote } from '@heard/core/post-identity'
import { actorPage, actorUrl, scopeOf, discoverActor } from './actors'
import { localMember } from './group-post'
import { context, digestId, note, objectId, origin } from './protocol'
import { publicPhoto } from './source'
import { pilot, signingKey, registerActor, type Pilot } from './store'
import { authenticate, exchange, InvalidActivity, remoteUrl } from './transport'
import { createAdminClient } from '../supabase-admin'
import { matrixGet, type PublicPost } from '../public-profile'

export function localPostRef(url: string) {
  if (!url.startsWith(origin + '/ap/')) return
  const parts = url.slice((origin + '/ap/').length).split('/')
  if (parts.length !== 3 || parts[1] !== 'posts') return
  try {
    const ref = postQuote({ actor: parts[0], event: decodeURIComponent(parts[2]!) })
    if (ref && objectId(ref.event, actorUrl(ref.actor)) === url) return ref
  } catch {
    // A malformed remote object URI cannot identify a Heard post.
    return
  }
}

export async function quoteSource(ref: PostQuote, writer: string) {
  const p = await pilot(ref.actor)
  const scope = p && scopeOf(p)
  if (!p?.enabled || !scope) return null
  const post = await publicPhoto(p.room_id, ref.event, 0, scope)
  const author = post && localMember(post.author)
  if (!post || !author || (writer !== actorUrl(author) && !post.allowQuotes)) return null
  let authority = author === ref.actor ? p : await pilot(author)
  if (!authority) {
    const account = await discoverActor(author)
    authority = account && (await registerActor(account.actor))
  }
  if (!authority?.enabled) return null
  if (writer !== actorUrl(author)) {
    const { data } = await createAdminClient()
      .from('activitypub_discussion_blocks')
      .select('actor')
      .in('local_actor', [...new Set([ref.actor, author])])
      .eq('actor', writer)
      .limit(1)
      .maybeSingle()
      .throwOnError()
    if (data) return null
    if (writer.startsWith(origin + '/ap/')) {
      const reader = writer.slice((origin + '/ap/').length)
      const member = '@' + reader + ':' + new URL(origin).host
      const state = await matrixGet(
        '/_matrix/client/v3/rooms/' +
          encodeURIComponent(authority.room_id) +
          '/state/m.room.member/' +
          encodeURIComponent(member),
      )
      if (state.status === 403) return null
      if (state.status !== 404) {
        if (!state.ok) throw Error('Matrix membership unavailable')
        if ((await state.json()).membership === 'ban') return null
      }
    }
  }
  return {
    author,
    authority,
    post,
    href: actorPage(scope) + '?post=' + encodeURIComponent(post.originalId ?? post.eventId),
  }
}

const fep = 'https://w3id.org/fep/044f#'
const gts = 'https://gotosocial.org/ns#'
const iri = (id: string) => ({ '@id': id, '@type': '@id' })
export const quoteContext = [
  context,
  {
    quote: iri(fep + 'quote'),
    quoteAuthorization: iri(fep + 'quoteAuthorization'),
    QuoteRequest: fep + 'QuoteRequest',
    QuoteAuthorization: fep + 'QuoteAuthorization',
    interactingObject: iri(gts + 'interactingObject'),
    interactionTarget: iri(gts + 'interactionTarget'),
    interactionPolicy: iri(gts + 'interactionPolicy'),
    canQuote: iri(gts + 'canQuote'),
    automaticApproval: iri(gts + 'automaticApproval'),
  },
]

// The original author's server signs the exact pair. Rechecking the live original when
// dereferenced also withdraws the stamp when the original disappears or becomes private.
export function approvalUrl(
  author: string,
  key: string,
  target: string,
  quote: string,
  writer: string,
) {
  const proof = createHmac('sha256', key)
    .update(JSON.stringify(['heard-quote-v1', author, target, quote, writer]))
    .digest('base64url')
  return (
    actorUrl(author) + '/quote-approval?' + new URLSearchParams({ target, quote, writer, proof })
  )
}

export async function readApproval(req: Request, author: string, p: Pilot) {
  const params = new URL(req.url).searchParams
  const target = params.get('target') ?? '',
    quote = params.get('quote') ?? '',
    writer = params.get('writer') ?? ''
  const ref = localPostRef(target)
  if (!ref || !quote || !writer || !p.enabled) return null
  const id = approvalUrl(author, await signingKey(p), target, quote, writer)
  if (id !== req.url || (await quoteSource(ref, writer))?.author !== author) return null
  return {
    '@context': quoteContext,
    type: 'QuoteAuthorization',
    id,
    attributedTo: actorUrl(author),
    interactingObject: quote,
    interactionTarget: target,
  }
}

export async function federatedNote(
  post: PublicPost,
  actor: string,
  page?: string,
  writer = actor,
) {
  const plain = note(post, actor, page, writer)
  if (!post.quote && post.allowQuotes === undefined) return plain
  const base = {
    ...plain,
    '@context': plain.sensitive
      ? [...quoteContext, { sensitive: context + '#sensitive' }]
      : quoteContext,
    interactionPolicy: {
      canQuote: { automaticApproval: [post.allowQuotes ? context + '#Public' : writer] },
    },
  }
  if (!post.quote) return base
  const source = await quoteSource(post.quote, writer)
  if (!source) return { ...base, quote: { type: 'Tombstone' } }
  const target = objectId(post.quote.event, actorUrl(post.quote.actor))
  return {
    ...base,
    quote: target,
    quoteAuthorization: approvalUrl(
      source.author,
      await signingKey(source.authority),
      target,
      base.id,
      writer,
    ),
    content:
      base.content +
      '<p class="quote-inline">RE: <a href="' +
      source.href +
      '">' +
      source.href +
      '</a></p>',
  }
}

export async function receiveQuoteRequest(
  req: Request,
  bytes: Buffer,
  value: Record<string, unknown>,
  name: string,
  p: Pilot,
) {
  const { id, actor: writer, object: target, instrument } = value
  const quote =
    typeof instrument === 'object' && instrument && 'id' in instrument ? instrument.id : instrument
  if (
    typeof id !== 'string' ||
    typeof writer !== 'string' ||
    typeof target !== 'string' ||
    typeof quote !== 'string' ||
    remoteUrl(id.split('#')[0]!).origin !== remoteUrl(writer).origin ||
    remoteUrl(quote).origin !== remoteUrl(writer).origin ||
    (typeof instrument === 'object' &&
      instrument &&
      'attributedTo' in instrument &&
      instrument.attributedTo !== writer)
  )
    throw new InvalidActivity('Invalid quote request')
  const ref = localPostRef(target)
  if (!ref) throw new InvalidActivity('Unknown original')
  const actor = actorUrl(name),
    key = await signingKey(p)
  const inbox = await authenticate(req, bytes, writer, key, undefined, actor)
  const source = p.enabled && (await quoteSource(ref, writer))
  const accepted = source && source.author === name
  if (accepted) {
    const note =
      typeof instrument === 'string'
        ? JSON.parse((await exchange(quote, key, undefined, actor)).toString())
        : instrument
    if (
      !note ||
      note.type !== 'Note' ||
      note.id !== quote ||
      note.attributedTo !== writer ||
      note.quote !== target
    )
      throw new InvalidActivity('Mismatched quote instrument')
  }
  const type = accepted ? 'Accept' : 'Reject'
  await exchange(
    inbox,
    key,
    {
      '@context': quoteContext,
      type,
      id: actor + '/quote-responses/' + digestId(type + id),
      actor,
      to: [writer],
      object: { type: 'QuoteRequest', actor: writer, id, object: target, instrument: quote },
      ...(accepted && { result: approvalUrl(name, key, target, quote, writer) }),
    },
    actor,
  )
  return new Response(null, { status: 202 })
}
