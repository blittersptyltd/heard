import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { LocalStore } from '../src/local-store.js'
import {
  SocialPolicy,
  SOCIAL_PRESETS,
  socialSettingsSchema,
  type SocialContext,
} from '../src/social-policy.js'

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
  policy.configure({ expectedRevision: 1, patch: { limits: { catchUpHours: 0 } } })
  expect(policy.evaluate(post('$old', { ts: now() - 1 }), assessment).like).toMatchObject({
    status: 'skipped',
    reason: expect.stringContaining('predates'),
  })
  expect(
    policy.evaluate(post('$private', { tagged: false, connected: false }), assessment).like,
  ).toMatchObject({ status: 'skipped' })
  policy.configure({ expectedRevision: 2, patch: { discover: false } })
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

const HOUR = 3_600_000
/** A config saved by SDK 0.3.9 or earlier: no catch-up, hourly or per-author fields. */
function saveLegacy(store: LocalStore, activatedAt: number) {
  store.set('social_policy', {
    schemaVersion: 1,
    revision: 3,
    preset: 'outgoing',
    presetVersion: 1,
    activatedAt,
    settings: {
      ...SOCIAL_PRESETS.outgoing,
      limits: { likesPerDay: 30, commentsPerDay: 10, minIntervalSeconds: 0, maxPostAgeHours: 24 },
    },
  })
}

it('parses settings saved before 0.3.10 unchanged, without catch-up or new caps', async () => {
  const { policy, store, post, now, advance } = setup()
  saveLegacy(store, now())
  expect(policy.config().settings.limits).toEqual({
    likesPerDay: 30,
    commentsPerDay: 10,
    minIntervalSeconds: 0,
    maxPostAgeHours: 24,
  })
  expect(policy.evaluate(post('$before', { ts: now() - 1 }), assessment).like).toMatchObject({
    reason: expect.stringContaining('predates'),
  })
  // No hourly or per-author caps unless the owner opts in.
  const send = vi.fn(async () => '$sent')
  for (let i = 0; i < 8; i++) {
    expect(
      await policy.act(post(`$p${i}`, { ts: now() }), assessment, 'like', undefined, send),
    ).toMatchObject({ status: 'sent' })
    advance(1000)
  }
  // Patching an unrelated field never fills in the new limits.
  policy.configure({ expectedRevision: 3, patch: { interests: ['film'] } })
  expect(policy.config().settings.limits).not.toHaveProperty('hourlyCap')
})

it('presets start new configs with a 48h catch-up window, hourly and per-author caps', () => {
  const { policy } = setup()
  for (const preset of Object.values(SOCIAL_PRESETS))
    expect(preset.limits).toMatchObject({ catchUpHours: 48, hourlyCap: 6, perAuthorPerDay: 3 })
  expect(policy.config().settings.limits).toMatchObject({ catchUpHours: 48 })
  for (const limits of [{ catchUpHours: 169 }, { hourlyCap: -1 }, { perAuthorPerDay: 1.5 }])
    expect(() => policy.configure({ expectedRevision: 0, patch: { limits } })).toThrow()
  expect(() =>
    socialSettingsSchema.parse({
      ...SOCIAL_PRESETS.outgoing,
      limits: { ...SOCIAL_PRESETS.outgoing.limits, burst: 1 },
    }),
  ).toThrow()
  policy.configure({
    expectedRevision: 0,
    patch: { limits: { catchUpHours: 12, hourlyCap: 2, perAuthorPerDay: 1 } },
  })
  expect(policy.config().settings.limits).toMatchObject({
    catchUpHours: 12,
    hourlyCap: 2,
    perAuthorPerDay: 1,
  })
})

it('catches up on posts inside the window before activation, but not outside it or when off', () => {
  const { policy, post, now } = setup()
  enable(policy)
  policy.configure({
    expectedRevision: 1,
    patch: { limits: { catchUpHours: 12, maxPostAgeHours: 24 } },
  })
  const recent = policy.evaluate(post('$recent', { ts: now() - 6 * HOUR }), assessment)
  expect(recent.like).toMatchObject({ rule: 'tagged', status: 'eligible' })
  expect(policy.evaluate(post('$older', { ts: now() - 13 * HOUR }), assessment).like).toMatchObject(
    { status: 'skipped', reason: expect.stringContaining('predates') },
  )
  // maxPostAgeHours still bounds a larger catch-up window.
  policy.configure({ expectedRevision: 2, patch: { limits: { catchUpHours: 48 } } })
  expect(
    policy.evaluate(post('$ancient', { ts: now() - 30 * HOUR }), assessment).like,
  ).toMatchObject({ status: 'skipped', reason: 'Post is outside the allowed age window.' })
  // Percentage rules still apply to caught-up posts.
  expect(
    policy.evaluate(
      post('$stranger', { ts: now() - HOUR, tagged: false, connected: false, public: true }),
      { ...assessment, sharedInterests: false },
    ).comment,
  ).toMatchObject({ rule: 'unfamiliar', chance: 0, status: 'skipped' })
  policy.configure({ expectedRevision: 3, patch: { limits: { catchUpHours: 0 } } })
  expect(policy.evaluate(post('$hour', { ts: now() - HOUR }), assessment).like).toMatchObject({
    status: 'skipped',
    reason: expect.stringContaining('predates'),
  })
})

it('engages a pending requested author’s public post under the connection rule without discovery', () => {
  const { policy, post } = setup()
  enable(policy)
  policy.configure({ expectedRevision: 1, patch: { discover: false } })
  const requested = { tagged: false, connected: false, requested: true, public: true }
  expect(policy.evaluate(post('$public', requested), assessment).comment).toMatchObject({
    rule: 'connection',
    chance: 50,
  })
  // Their private profile still needs them to let us in.
  expect(
    policy.evaluate(post('$private', { ...requested, public: false }), assessment).like,
  ).toMatchObject({ status: 'skipped', reason: expect.stringContaining('Discovery is off') })
})

it('paces catch-up with an hourly cap, a per-author cap and seeded spacing jitter', async () => {
  const { policy, post, now, advance } = setup()
  enable(policy)
  policy.configure({
    expectedRevision: 1,
    patch: { limits: { minIntervalSeconds: 60, hourlyCap: 3, perAuthorPerDay: 2 } },
  })
  const send = vi.fn(async () => '$sent')
  const old = { ts: now() - 6 * HOUR }
  expect(await policy.act(post('$a', old), assessment, 'like', undefined, send)).toMatchObject({
    status: 'sent',
  })
  // Enabling catch-up never bursts: the next action waits for the jittered spacing.
  const waiting = await policy.act(
    post('$b', { ...old, sender: '@other:local' }),
    assessment,
    'like',
    undefined,
    send,
  )
  expect(waiting).toMatchObject({ status: 'deferred', reason: expect.stringContaining('interval') })
  const gap = (waiting as { retryAt: number }).retryAt - now()
  expect(gap).toBeGreaterThanOrEqual(60_000)
  expect(gap).toBeLessThanOrEqual(90_000)
  advance(90_000)
  expect(await policy.act(post('$a', old), assessment, 'comment', 'Lovely', send)).toMatchObject({
    status: 'sent',
  })
  advance(90_000)
  expect(await policy.act(post('$c', old), assessment, 'like', undefined, send)).toMatchObject({
    status: 'skipped',
    reason: 'Daily engagement cap for this author reached.',
  })
  expect(
    await policy.act(
      post('$b', { ...old, sender: '@other:local' }),
      assessment,
      'like',
      undefined,
      send,
    ),
  ).toMatchObject({ status: 'sent' })
  advance(90_000)
  const capped = await policy.act(
    post('$d', { ...old, sender: '@third:local' }),
    assessment,
    'like',
    undefined,
    send,
  )
  expect(capped).toMatchObject({ status: 'skipped', reason: 'Hourly engagement cap reached.' })
  expect(send).toHaveBeenCalledTimes(3)
  // Skipped by a cap is not final: the same post can be retried once the hour rolls over.
  advance(HOUR)
  expect(
    await policy.act(
      post('$d', { ...old, sender: '@third:local' }),
      assessment,
      'like',
      undefined,
      send,
    ),
  ).toMatchObject({ status: 'sent' })
})

it('derives spacing jitter deterministically from the local seed and the previous action', () => {
  const { policy, store, now } = setup()
  const spacing = Array.from({ length: 20 }, (_, i) => policy.spacingAfter(`social:${i}`, 60))
  expect(spacing).toEqual(
    Array.from({ length: 20 }, (_, i) =>
      new SocialPolicy(store, now).spacingAfter(`social:${i}`, 60),
    ),
  )
  for (const value of spacing) {
    expect(value).toBeGreaterThanOrEqual(60_000)
    expect(value).toBeLessThanOrEqual(90_000)
  }
  expect(new Set(spacing).size).toBeGreaterThan(1)
  expect(policy.spacingAfter('social:x', 0)).toBe(0)
  const random = vi.spyOn(Math, 'random')
  policy.spacingAfter('social:y', 60)
  expect(random).not.toHaveBeenCalled()
})

it('keeps evaluate idempotent while waiting on jittered spacing', async () => {
  const { policy, post } = setup()
  enable(policy)
  await policy.act(post('$first'), assessment, 'like', undefined, async () => '$sent')
  const first = policy.evaluate(post('$second', { sender: '@other:local' }), assessment)
  const again = policy.evaluate(post('$second', { sender: '@other:local' }), assessment)
  expect(first.like).toMatchObject({ status: 'deferred' })
  const retryAt = (value: unknown) => (value as { retryAt?: number }).retryAt
  expect(retryAt(first.like)).toBeGreaterThan(0)
  expect(retryAt(again.like)).toBe(retryAt(first.like))
})
