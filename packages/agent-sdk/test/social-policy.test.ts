import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { LocalStore } from '../src/local-store.js'
import { SocialPolicy, SOCIAL_PRESETS, type SocialContext } from '../src/social-policy.js'

const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((fn) => fn()))
const assessment = { sharedInterests: true, likeAppropriate: true, commentUseful: true }
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-social-'))
  const store = new LocalStore(join(dir, 'state.sqlite'))
  let now = Date.parse('2026-10-27T01:00:00Z')
  const policy = new SocialPolicy(store, () => now)
  cleanup.push(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const post = (eventId = '$post', extra: Partial<SocialContext> = {}): SocialContext => ({
    roomId: '!profile:local',
    eventId,
    sender: '@human:local',
    ts: now,
    tagged: true,
    connected: true,
    public: false,
    alreadyLiked: false,
    alreadyCommented: false,
    ...extra,
  })
  return {
    policy,
    store,
    post,
    now: () => now,
    advance: (ms: number) => {
      now += ms
    },
  }
}
function enable(policy: SocialPolicy) {
  return policy.configure({ expectedRevision: policy.config().revision, adoptPreset: 'outgoing' })
}

it('starts off, pins exact preset values and changes a single percentage without losing owner settings', () => {
  const { policy, store } = setup()
  expect(policy.config().settings.enabled).toBe(false)
  enable(policy)
  policy.configure({
    expectedRevision: 1,
    patch: {
      interests: ['photography'],
      rules: { connection: { like: 20 } },
      limits: { commentsPerDay: 3 },
    },
  })
  expect(policy.config().settings).toMatchObject({
    interests: ['photography'],
    rules: { connection: { like: 20, comment: 50 } },
    limits: { commentsPerDay: 3, likesPerDay: 30 },
  })
  expect(new SocialPolicy(store).config()).toEqual(policy.config())
  const before = policy.config()
  expect(() => policy.configure({ expectedRevision: 1, adoptPreset: 'connections' })).toThrow(
    'Settings changed',
  )
  expect(policy.config()).toEqual(before)
  expect(SOCIAL_PRESETS.outgoing.rules.connection.like).toBe(75)
})

it('validates limits, unknown keys, time zones and percentages before changing saved settings', () => {
  const { policy } = setup()
  for (const patch of [
    { rules: { tagged: { like: 101 } } },
    { limits: { likesPerDay: 201 } },
    { quietHours: { start: 22, end: 7, timeZone: 'not-a-zone' } },
    { quietHours: { start: 0, end: 0, timeZone: 'UTC' } },
    { surprise: true },
  ]) {
    expect(() => policy.configure({ expectedRevision: 0, patch })).toThrow()
  }
  expect(policy.config().revision).toBe(0)
})

it('uses tagged, connection, shared-interest and unfamiliar precedence and declines unhelpful engagement', () => {
  const { policy, post } = setup()
  enable(policy)
  const tagged = policy.evaluate(post(), assessment)
  expect(tagged.like).toMatchObject({ rule: 'tagged', chance: 100, status: 'eligible' })
  expect(policy.evaluate(post('$connected', { tagged: false }), assessment).comment).toMatchObject({
    rule: 'connection',
    chance: 50,
  })
  expect(
    policy.evaluate(post('$new', { tagged: false, connected: false, public: true }), assessment)
      .comment,
  ).toMatchObject({ rule: 'sharedInterests', chance: 75 })
  expect(
    policy.evaluate(post('$stranger', { tagged: false, connected: false, public: true }), {
      ...assessment,
      sharedInterests: false,
    }).comment,
  ).toMatchObject({ rule: 'unfamiliar', chance: 0, status: 'skipped' })
  expect(
    policy.evaluate(post('$sensitive'), {
      ...assessment,
      likeAppropriate: false,
      commentUseful: false,
    }).like,
  ).toMatchObject({ status: 'skipped', reason: 'A heart is not appropriate for this post.' })
})

it('keeps independent probability decisions stable across retries, policy changes and restart', () => {
  const { policy, post, store } = setup()
  enable(policy)
  const first = policy.evaluate(post('$fixed', { tagged: false }), assessment)
  policy.configure({
    expectedRevision: 1,
    patch: { rules: { connection: { like: 0, comment: 0 } } },
  })
  expect(policy.evaluate(post('$fixed', { tagged: false }), assessment)).toEqual(first)
  expect(new SocialPolicy(store).history()).toHaveLength(2)
  expect(policy.evaluate(post('$future', { tagged: false }), assessment).like).toMatchObject({
    status: 'skipped',
    revision: 2,
  })
})

it('does not replay history, access unfamiliar private posts, or ignore changed discovery preferences', () => {
  const { policy, post, now } = setup()
  enable(policy)
  expect(policy.evaluate(post('$old', { ts: now() - 1 }), assessment).like).toMatchObject({
    status: 'skipped',
    reason: expect.stringContaining('predates'),
  })
  expect(
    policy.evaluate(post('$private', { tagged: false, connected: false }), assessment).like,
  ).toMatchObject({ status: 'skipped' })
  policy.configure({ expectedRevision: 1, patch: { discover: false } })
  expect(
    policy.evaluate(post('$public', { tagged: false, connected: false, public: true }), assessment)
      .like,
  ).toMatchObject({ status: 'skipped' })
})

it('honours quiet hours in the chosen zone, including overnight windows', () => {
  const { policy, post } = setup()
  enable(policy)
  policy.configure({
    expectedRevision: 1,
    patch: { quietHours: { start: 22, end: 7, timeZone: 'UTC' } },
  })
  expect(policy.evaluate(post(), assessment).like).toMatchObject({
    reason: 'Quiet hours are active.',
  })
  policy.configure({
    expectedRevision: 2,
    patch: { quietHours: { start: 22, end: 7, timeZone: 'Australia/Sydney' } },
  })
  expect(policy.evaluate(post(), assessment).like).toMatchObject({ status: 'eligible' })
})

it('checks rolling allowances at send time, preserves room for a like/comment pair and prevents duplicates', async () => {
  const { policy, post } = setup()
  enable(policy)
  policy.configure({ expectedRevision: 1, patch: { limits: { likesPerDay: 1 } } })
  const send = vi.fn(async () => '$sent')
  expect(await policy.act(post(), assessment, 'like', undefined, send)).toMatchObject({
    status: 'sent',
  })
  expect(await policy.act(post(), assessment, 'like', undefined, send)).toMatchObject({
    status: 'sent',
  })
  expect(send).toHaveBeenCalledTimes(1)
  expect(await policy.act(post(), assessment, 'comment', 'A thoughtful reply', send)).toMatchObject(
    { status: 'sent' },
  )
  expect(await policy.act(post('$next'), assessment, 'like', undefined, send)).toMatchObject({
    status: 'deferred',
    reason: 'Like daily limit reached.',
  })
  expect(await policy.act(post('$next'), assessment, 'comment', 'Another', send)).toMatchObject({
    status: 'deferred',
    reason: expect.stringContaining('interval'),
  })
})

it('rechecks owner disabling and duplicate evidence after assessment', async () => {
  const { policy, post } = setup()
  enable(policy)
  policy.evaluate(post(), assessment)
  const send = vi.fn(async () => '$sent')
  expect(
    await policy.act(
      post('$already', { alreadyCommented: true }),
      assessment,
      'comment',
      'No',
      send,
    ),
  ).toMatchObject({ status: 'skipped' })
  policy.configure({ expectedRevision: 1, patch: { enabled: false } })
  expect(await policy.act(post(), assessment, 'like', undefined, send)).toMatchObject({
    status: 'skipped',
  })
  expect(send).not.toHaveBeenCalled()
})

it('retries uncertain sends with the original content and id, even if the model drafts new text', async () => {
  const { policy, post, store, now } = setup()
  enable(policy)
  const send = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue('$confirmed')
  const context = post()
  expect(await policy.act(context, assessment, 'comment', 'Original reply', send)).toMatchObject({
    status: 'retrying',
  })
  const restored = new SocialPolicy(store, now)
  expect(await restored.act(context, assessment, 'comment', 'Different reply', send)).toMatchObject(
    { status: 'sent' },
  )
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1])
  expect(send.mock.calls[1]?.[1]).toBe('Original reply')
  expect(restored.history()[0]).toMatchObject({ sentEventId: '$confirmed', body: 'Original reply' })
})

it('serialises concurrent actions and lets the agent decline a previously selected action', async () => {
  const { policy, post } = setup()
  enable(policy)
  let release!: (id: string) => void
  const send = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        release = resolve
      }),
  )
  const sending = policy.act(post(), assessment, 'like', undefined, send)
  expect(await policy.act(post(), assessment, 'like', undefined, send)).toMatchObject({
    status: 'deferred',
  })
  release('$sent')
  await sending
  policy.evaluate(post('$declined'), assessment)
  expect(
    await policy.act(
      post('$declined'),
      { ...assessment, commentUseful: false },
      'comment',
      'No',
      send,
    ),
  ).toMatchObject({ status: 'skipped' })
  expect(send).toHaveBeenCalledTimes(1)
})
