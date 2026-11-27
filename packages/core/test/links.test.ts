/**
 * Link previews in Messages and comments: link extraction that is safe around emoji and prose,
 * the "card must match a link in the text" rule, no cards in encrypted chats, and (with the
 * local homeserver) comment cards that ride inside the event and follow edits.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  HeardClient,
  LINK_PREVIEW_KEY,
  chatLinkPreviews,
  clampGraphemes,
  comment,
  comments,
  createGroupChat,
  acceptGroupChat,
  editComment,
  firstLink,
  firstPostLink,
  leaveGroup,
  linkPreviewContent,
  linkSegments,
  messageLinkPreview,
  type HeardMessage,
} from '../src/index.js'

const card = { url: 'https://example.com/page', title: 'Example', description: 'About' }

describe('link extraction', () => {
  it('keeps malformed URL text readable instead of throwing from validation', () => {
    for (const text of [
      'Try http://[broken then continue',
      'See https://%zz and https://example.com/',
      'Use http://:bad/ here',
    ]) {
      expect(
        linkSegments(text)
          .map((segment) => segment.text)
          .join(''),
      ).toBe(text)
    }
    expect(firstLink('Try http://[broken then https://example.com/')).toBe('https://example.com/')
    expect(
      messageLinkPreview({ [LINK_PREVIEW_KEY]: { ...card, url: 'http://[broken' } }, 'text'),
    ).toBeUndefined()
  })
  it.each([
    ['See https://example.com/page.', 'https://example.com/page'],
    ['(https://example.com/a)', 'https://example.com/a'],
    ['https://en.wikipedia.org/wiki/Foo_(bar)', 'https://en.wikipedia.org/wiki/Foo_(bar)'],
    ['look https://example.com/a😀 nice', 'https://example.com/a'],
    ['family https://example.com/👩‍👩‍👧', 'https://example.com/'],
    ['flag https://example.com/au🇦🇺', 'https://example.com/au'],
    ['quote "https://example.com/q"', 'https://example.com/q'],
    ['中文https://example.com/z。好的', 'https://example.com/z'],
    ['keycap https://example.com/1️⃣', 'https://example.com/1'],
    ['https://example.com/über?q=1#top!', 'https://example.com/über?q=1#top'],
  ])('%s', (text, url) => {
    expect(firstLink(text)).toBe(url)
    expect(firstPostLink(text)).toBe(url)
  })

  it('ignores unsafe or credentialed links and keeps every character of the text', () => {
    expect(firstLink('javascript:alert(1) and https://user:pw@example.com')).toBeUndefined()
    expect(firstLink('ftp://example.com https://ok.example/')).toBe('https://ok.example/')
    const text = 'Hi 👋🏽 https://a.example/x, then https://b.example/y!'
    const segments = linkSegments(text)
    expect(segments.map((s) => s.text).join('')).toBe(text)
    expect(segments.filter((s) => s.url).map((s) => s.url)).toEqual([
      'https://a.example/x',
      'https://b.example/y',
    ])
  })

  it('clamps by length without splitting an emoji', () => {
    expect(clampGraphemes('ab👩‍👩‍👧', 5)).toBe('ab')
    expect(clampGraphemes('ab👍🏽cd', 6)).toBe('ab👍🏽')
    expect(clampGraphemes('short', 10)).toBe('short')
  })
})

describe('chat preview rule', () => {
  it('previews only unencrypted chats; unknown rooms count as encrypted', () => {
    expect(chatLinkPreviews({ hasEncryptionStateEvent: () => true })).toBe(false)
    expect(chatLinkPreviews({ hasEncryptionStateEvent: () => false })).toBe(true)
    expect(chatLinkPreviews(null)).toBe(false)
    expect(chatLinkPreviews(undefined)).toBe(false)
  })
})

describe('message previews', () => {
  it('only shows a card whose link is written in the text', () => {
    const content = { [LINK_PREVIEW_KEY]: card }
    expect(messageLinkPreview(content, 'read https://example.com/page')).toEqual(card)
    expect(messageLinkPreview(content, 'read https://evil.example/login')).toBeUndefined()
    expect(messageLinkPreview(content, 'no link')).toBeUndefined()
    // Normalised comparison: a bare host matches its trailing-slash form.
    expect(
      messageLinkPreview(
        { [LINK_PREVIEW_KEY]: { ...card, url: 'https://example.com/' } },
        'https://example.com',
      ),
    ).toBeDefined()
    expect(
      messageLinkPreview({ [LINK_PREVIEW_KEY]: { ...card, url: 'javascript:alert(1)' } }, 'x'),
    ).toBeUndefined()
  })

  it('validates content before sending; private rooms need an encrypted thumbnail', () => {
    expect(linkPreviewContent(true, 'https://example.com/page', undefined)).toEqual({})
    expect(linkPreviewContent(true, 'see https://example.com/page', card)).toEqual({
      [LINK_PREVIEW_KEY]: card,
    })
    expect(() => linkPreviewContent(false, 'other text', card)).toThrow(/in the message/)
    const plainImage = { url: 'mxc://x/y', info: { mimetype: 'image/jpeg', size: 10 } }
    expect(() =>
      linkPreviewContent(true, 'https://example.com/page', { ...card, image: plainImage }),
    ).toThrow(/encrypted/)
    expect(
      linkPreviewContent(false, 'https://example.com/page', { ...card, image: plainImage }),
    ).toEqual({ [LINK_PREVIEW_KEY]: { ...card, image: plainImage } })
    expect(() =>
      linkPreviewContent(false, 'https://example.com/page', { ...card, title: 'x'.repeat(301) }),
    ).toThrow()
  })
})

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'
async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}
async function waitFor<T>(check: () => T | Promise<T>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 100))
  }
}
const opts = {
  homeserverUrl: HOMESERVER_URL,
  cryptoStore: 'memory' as const,
  logLevel: 'silent' as const,
}

describe.skipIf(!(await homeserverUp()))('link previews on the homeserver', () => {
  const alice = new HeardClient(opts)
  const bob = new HeardClient(opts)
  let roomId = ''

  beforeAll(async () => {
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      bob.login({ username: 'bob', password: PASSWORD }),
    ])
    const invited = bob.waitForInvite()
    roomId = await createGroupChat(alice.matrix, { name: 'Links', members: [bob.userId] })
    await invited
    await waitFor(() => bob.matrix.getRoom(roomId))
    await acceptGroupChat(bob.matrix, roomId)
    await alice.waitForMember(roomId, bob.userId)
  })

  afterAll(async () => {
    for (const c of [bob, alice]) await leaveGroup(c.matrix, roomId).catch(() => undefined)
    await Promise.all([alice.logout(), bob.logout()])
  })

  it('never attaches a card in an encrypted chat, even when a caller passes one', async () => {
    const got = new Promise<HeardMessage>((resolve) => {
      const stop = bob.onMessage((m) => {
        if (m.roomId === roomId && m.sender === alice.userId) {
          stop()
          resolve(m)
        }
      })
    })
    await alice.sendText(roomId, 'look 👀 https://example.com/page', card)
    const message = await got
    expect(message.wasEncrypted).toBe(true)
    expect(message.preview).toBeUndefined()
    const event = alice.matrix.getRoom(roomId)!.findEventById(message.eventId)!
    expect(event.getContent()[LINK_PREVIEW_KEY]).toBeUndefined()
  })

  it('comment cards survive edits that keep the link and drop when it is removed', async () => {
    const postId = await alice.sendText(roomId, 'root')
    const id = await comment(bob.matrix, roomId, postId, 'https://example.com/page 🔥', [], card)
    const room = alice.matrix.getRoom(roomId)!
    const read = () => comments(room, postId).find((c) => c.eventId === id)
    expect((await waitFor(read))!.preview).toEqual(card)
    await waitFor(() => bob.matrix.getRoom(roomId)?.findEventById(id))
    await editComment(bob.matrix, roomId, id, 'still https://example.com/page')
    await waitFor(() => read()?.body === 'still https://example.com/page')
    expect(read()!.preview).toEqual(card)
    await editComment(bob.matrix, roomId, id, 'never mind')
    await waitFor(() => read()?.body === 'never mind')
    expect(read()!.preview).toBeUndefined()
  })
})
