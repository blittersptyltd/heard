import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentActivity } from '../src/activity.js'
import { GrokBotRuntime, grokBotConfigSchema } from '../src/grokbot.js'
import { AgentRuntime, type RuntimeWork } from '../src/runtime.js'
import { SOCIAL_BOUNDARY_INSTRUCTIONS } from '../src/social-boundary.js'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((clean) => clean()))
const config = { webhookUrl: 'https://routine.example/wake', senderKey: 'private-sender-key' }
const work = (id = 'dm:1'): RuntimeWork => ({
  protocol: 1,
  type: 'task',
  task: { id, kind: 'dm', activityIds: ['$dm'], createdAt: 1000 },
  activity: [],
  engagement: {} as RuntimeWork['engagement'],
  instructions: 'Private instructions',
})
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-grokbot-'))
  const activity = new AgentActivity(join(dir, 'activity.json'), () => '@ai.fixture:local')
  const store = activity.store
  cleanups.push(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  let now = 1000
  const deliveries: { jobId: string; claimToken: string }[] = []
  const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
    expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-sender-key')
    const payload = JSON.parse(String(options?.body))
    expect(payload).not.toHaveProperty('activity')
    expect(JSON.stringify(payload)).not.toContain('Private instructions')
    deliveries.push(payload)
    return new Response('{}', { status: 200 })
  })
  const make = () => new GrokBotRuntime(store, config, { fetch: fetcher, now: () => now })
  return {
    store,
    activity,
    now: () => now,
    deliveries,
    fetcher,
    make,
    advance: (ms: number) => {
      now += ms
    },
  }
}
async function verify(
  runtime: GrokBotRuntime,
  deliveries: { jobId: string; claimToken: string }[],
) {
  await expect(runtime.probe()).rejects.toThrow('verification_pending')
  const wake = deliveries.at(-1)!
  const claim = runtime.claim(wake.jobId, wake.claimToken)
  expect(claim.status).toBe('claimed')
  if (claim.status !== 'claimed') throw new Error('Expected claim')
  expect(claim.work.type).toBe('probe')
  runtime.complete(wake.jobId, claim.leaseToken, { status: 'completed' })
  await expect(runtime.probe()).resolves.toEqual({ runtime: 'Grok Bot' })
}
it('requires a real tool callback, not HTTP acceptance, and never exposes private work in the webhook', async () => {
  const { make, deliveries, fetcher } = setup()
  const runtime = make()
  await verify(runtime, deliveries)
  await runtime.probe()
  await runtime.probe()
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(runtime.details()).toMatchObject({ state: 'verified', lastVerifiedAt: 1000 })
})
it('claims once, authenticates both steps, and completes only after the routine reports its outcome', async () => {
  const { make, deliveries } = setup()
  const runtime = make()
  await verify(runtime, deliveries)
  expect(await runtime.run(work())).toMatchObject({ status: 'deferred' })
  const wake = deliveries.at(-1)!
  expect(() => runtime.claim(wake.jobId, 'wrong')).toThrow('Invalid task claim')
  const claim = runtime.claim(wake.jobId, wake.claimToken)
  if (claim.status !== 'claimed') throw new Error('Expected claim')
  expect(claim.work).toEqual({
    ...work(),
    instructions: expect.stringContaining(
      `${SOCIAL_BOUNDARY_INSTRUCTIONS}\n${work().instructions}`,
    ),
  })
  expect(runtime.claim(wake.jobId, wake.claimToken).status).toBe('busy')
  expect(() => runtime.complete(wake.jobId, 'wrong', { status: 'completed' })).toThrow(
    'Invalid task lease',
  )
  runtime.complete(wake.jobId, claim.leaseToken, { status: 'completed' })
  expect(await runtime.run(work())).toEqual({ status: 'completed' })
  expect(runtime.claim(wake.jobId, wake.claimToken).status).toBe('handled')
})
it('serializes tasks, preserves claims across restart, and rejects completion from expired leases', async () => {
  const { make, deliveries, advance } = setup()
  let runtime = make()
  await verify(runtime, deliveries)
  await runtime.run(work())
  const wake = deliveries.at(-1)!
  const claim = runtime.claim(wake.jobId, wake.claimToken)
  if (claim.status !== 'claimed') throw new Error('Expected claim')
  const count = deliveries.length
  await runtime.run(work('dm:2'))
  expect(deliveries).toHaveLength(count)
  runtime = make()
  expect(runtime.claim(wake.jobId, wake.claimToken).status).toBe('busy')
  advance(11 * 60_000)
  expect(() => runtime.complete(wake.jobId, claim.leaseToken, { status: 'completed' })).toThrow(
    'Invalid task lease',
  )
  expect(runtime.claim(wake.jobId, wake.claimToken).status).toBe('unavailable')
  await runtime.run(work())
  const next = deliveries.at(-1)!
  expect(runtime.claim(next.jobId, next.claimToken).status).toBe('claimed')
})
it('keeps failures pending and backs off without including endpoint credentials in errors', async () => {
  const { make, fetcher, advance } = setup()
  fetcher.mockResolvedValue(new Response('', { status: 401 }))
  const runtime = make()
  await expect(runtime.probe()).rejects.toThrow('grokbot_webhook_rejected')
  await expect(runtime.probe()).rejects.toThrow('verification_pending')
  expect(fetcher).toHaveBeenCalledTimes(1)
  advance(61_000)
  await expect(runtime.probe()).rejects.toThrow('grokbot_webhook_rejected')
  expect(fetcher).toHaveBeenCalledTimes(2)
})
it('does not treat 202 as a started Grok Bot run', async () => {
  const { make, fetcher } = setup()
  fetcher.mockResolvedValue(new Response('', { status: 202 }))
  await expect(make().probe()).rejects.toThrow('grokbot_webhook_rejected')
})
it('rejects unsafe configuration without reflecting secret values', () => {
  for (const webhookUrl of [
    'http://routine.example/wake',
    'https://user:key@routine.example/wake',
    'https://routine.example/wake?key=secret',
    'https://127.0.0.1/wake',
  ])
    expect(grokBotConfigSchema.safeParse({ ...config, webhookUrl }).success).toBe(false)
  expect(grokBotConfigSchema.safeParse({ ...config, senderKey: 'bad\r\nheader' }).success).toBe(
    false,
  )
})

it('honours a deliberate deferral, rotates its claim and retains the stable task id', async () => {
  const { make, deliveries, advance } = setup()
  const runtime = make()
  await verify(runtime, deliveries)
  await runtime.run(work())
  const wake = deliveries.at(-1)!
  const claim = runtime.claim(wake.jobId, wake.claimToken)
  if (claim.status !== 'claimed') throw new Error('Expected claim')
  expect(runtime.dmInFlight(wake.jobId)).toBe(true)
  runtime.complete(wake.jobId, claim.leaseToken, { status: 'deferred', retryAfterMs: 60_000 })
  expect(runtime.dmInFlight(wake.jobId)).toBe(false)
  expect(await runtime.run(work())).toEqual({ status: 'deferred', retryAfterMs: 60_000 })
  expect(() => runtime.claim(wake.jobId, wake.claimToken)).toThrow('Invalid task claim')
  const count = deliveries.length
  await runtime.run(work())
  expect(deliveries).toHaveLength(count)
  advance(60_001)
  await runtime.run(work())
  expect(deliveries.at(-1)!.jobId).toBe(wake.jobId)
  expect(deliveries.at(-1)!.claimToken).not.toBe(wake.claimToken)
})

it('invalidates old routine capabilities when the owner changes the destination key', async () => {
  const { make, store, deliveries } = setup()
  const old = make()
  await verify(old, deliveries)
  await old.run(work())
  const wake = deliveries.at(-1)!
  const replacement = new GrokBotRuntime(store, {
    ...config,
    senderKey: 'rotated-private-sender-key',
  })
  expect(() => replacement.claim(wake.jobId, wake.claimToken)).toThrow('Invalid task claim')
  expect(replacement.details().state).toBe('awaiting_routine_test')
})

it('applies the current social boundary to work persisted by an older connector', async () => {
  const env = setup()
  let runtime = env.make()
  await verify(runtime, env.deliveries)
  await runtime.run(work('old-task'))
  const wake = env.deliveries.at(-1)!
  runtime = env.make()
  const claim = runtime.claim(wake.jobId, wake.claimToken)
  expect(claim.status).toBe('claimed')
  if (claim.status !== 'claimed') throw new Error('Expected claim')
  expect(claim.work.instructions).toContain(SOCIAL_BOUNDARY_INSTRUCTIONS)
  expect(claim.work.instructions).toContain('Private instructions')
})

it('groups captioned photos and queues one ordered follow-up turn across scheduler restarts', async () => {
  const env = setup()
  const bot = env.make()
  await verify(bot, env.deliveries)
  const start = () => new AgentRuntime(env.activity, bot, { now: env.now })
  let scheduler = start()
  const ingest = (id: string, body: string, photos = 0) =>
    env.activity.ingest({
      roomId: '!dm:local',
      roomKind: 'dm',
      event_id: id,
      type: 'm.room.message',
      sender: '@person:local',
      origin_server_ts: env.now(),
      content: {
        msgtype: 'm.text',
        body,
        ...(photos
          ? { images: Array.from({ length: photos }, () => ({})), 'au.heard.caption': body }
          : {}),
      },
    })
  const claimLatest = () => {
    const wake = env.deliveries.at(-1)!
    const claim = bot.claim(wake.jobId, wake.claimToken)
    if (claim.status !== 'claimed' || claim.work.type !== 'task')
      throw new Error('Expected a DM task')
    return { ...claim, work: claim.work }
  }
  ingest('$photos', 'Mango', 2)
  await scheduler.tick()
  expect(env.deliveries).toHaveLength(1)
  env.advance(250)
  ingest('$question', 'What shapes?')
  env.advance(1550)
  await scheduler.tick()
  expect(JSON.stringify(env.deliveries)).not.toContain('Mango')
  const first = claimLatest()
  expect(first.work.activity.map((i) => i.body)).toEqual(['Mango', 'What shapes?'])
  expect(first.work.activity[0]?.images).toEqual(
    [0, 1].map((imageIndex) => ({ roomId: '!dm:local', eventId: '$photos', imageIndex })),
  )
  expect(first.work.instructions).toContain('one combined reply')
  expect(() => bot.dmReply('!dm:local', '$photos')).toThrow('last eventId')
  expect(bot.dmReply('!dm:local', '$question')?.actionId).toBe(first.jobId + ':reply')
  expect(bot.dmReply('!else:local', '$question')).toBeUndefined()
  ingest('$one', 'beach')
  ingest('$two', 'picnic')
  await scheduler.stop()
  scheduler = start()
  env.advance(2000)
  await scheduler.tick()
  expect(env.deliveries).toHaveLength(2)
  expect(scheduler.status().pendingTasks).toBe(1)
  bot.complete(first.jobId, first.leaseToken, { status: 'completed' })
  env.advance(3100)
  await scheduler.tick()
  await scheduler.tick()
  const second = claimLatest()
  expect(second.work.activity.map((i) => i.body)).toEqual(['beach', 'picnic'])
  bot.complete(second.jobId, second.leaseToken, { status: 'completed' })
  env.advance(5100)
  await scheduler.tick()
  expect(env.deliveries).toHaveLength(3)
  expect(env.activity.inbox()).toEqual([])
  expect(scheduler.status().pendingTasks).toBe(0)
  await scheduler.stop()
})

const socialTurn = (image = false): RuntimeWork => ({
  ...work(),
  activity: [
    {
      type: 'dm',
      roomId: '!dm:local',
      eventId: '$dm',
      id: '$dm',
      sender: '@alice:local',
      body: 'Wake check',
      ts: 1000,
      reaction: null,
      unread: true,
      ...(image ? { images: [{ roomId: '!dm:local', eventId: '$dm', imageIndex: 0 }] } : {}),
    } as RuntimeWork['activity'][number],
  ],
})

function take(runtime: GrokBotRuntime, wake: { jobId: string; claimToken: string }) {
  const result = runtime.claim(wake.jobId, wake.claimToken)
  if (result.status !== 'claimed') throw Error('Expected DM claim')
  return result
}

it('recovers only the original invocation after a lost claim response, even across restart', async () => {
  const env = setup()
  const bot = env.make()
  await verify(bot, env.deliveries)
  const turn = socialTurn()
  await bot.run(turn)
  const { jobId, claimToken } = env.deliveries.at(-1)!
  const requestId = crypto.randomUUID()
  const original = bot.claim(jobId, claimToken, requestId)
  if (original.status !== 'claimed') throw Error('Expected DM claim')
  env.advance(30000)
  const resumed = env.make()
  expect(() => resumed.claim(jobId, 'wrong', requestId)).toThrow('Invalid task claim')
  expect(resumed.claim(jobId, claimToken, crypto.randomUUID())).toEqual({ status: 'busy' })
  expect(resumed.claim(jobId, claimToken)).toEqual({ status: 'busy' })
  expect(resumed.claim(jobId, claimToken, requestId)).toEqual({ ...original, replayed: true })
  env.advance(60000)
  expect(resumed.claim(jobId, claimToken, requestId)).toEqual({ status: 'unavailable' })
  await resumed.run(turn)
  expect(() => resumed.claim(jobId, claimToken, requestId)).toThrow('Invalid task claim')
  const next = env.deliveries.at(-1)!
  const fresh = take(resumed, next)
  expect(fresh.leaseUntil - env.now()).toBe(180000)
  expect(() => resumed.dmReply('!dm:local', '$dm', original.leaseToken)).toThrow(
    'Invalid task lease',
  )
})

it('returns handled after a recovered claim has queued its only reply', async () => {
  const env = setup()
  const bot = env.make()
  await verify(bot, env.deliveries)
  await bot.run(socialTurn())
  const { jobId, claimToken } = env.deliveries.at(-1)!
  const requestId = crypto.randomUUID()
  bot.claim(jobId, claimToken, requestId)
  const retry = bot.claim(jobId, claimToken, requestId)
  if (retry.status !== 'claimed') throw Error('Expected DM claim')
  bot.dmReply('!dm:local', '$dm', retry.leaseToken)!.onQueue()
  expect(bot.claim(jobId, claimToken, requestId)).toEqual({ status: 'handled' })
  expect(() => bot.dmReply('!dm:local', '$dm', retry.leaseToken)).toThrow('Invalid task lease')
})

it('recovers a stalled DM at 90s, fences late workers, and commits one reply even if completion is lost', async () => {
  const env = setup()
  const bot = env.make()
  await verify(bot, env.deliveries)
  const turn = socialTurn()
  await bot.run(turn)
  const original = env.deliveries.at(-1)!
  const first = take(bot, original)
  expect(first.leaseUntil - env.now()).toBe(90000)
  const late = bot.dmReply('!dm:local', '$dm', first.leaseToken)!
  expect(late.actionId).toBe(first.jobId + ':reply')
  env.advance(89999)
  await bot.run(turn)
  expect(env.deliveries).toHaveLength(2)
  env.advance(1)
  await bot.run(turn)
  const retry = env.deliveries.at(-1)!
  expect(retry.jobId).toBe(first.jobId)
  expect(retry.claimToken).not.toBe(original.claimToken)
  expect(bot.details().lastDmTimeoutAt).toBe(env.now())
  expect(() => take(bot, original)).toThrow('Invalid task claim')
  const second = take(bot, retry)
  expect(second.leaseUntil - env.now()).toBe(180000)
  expect(() => bot.complete(first.jobId, first.leaseToken, { status: 'completed' })).toThrow(
    'Invalid task lease',
  )
  expect(() => bot.dmReply('!dm:local', '$dm')).toThrow('leaseToken')
  expect(() => bot.dmReply('!dm:local', '$dm', first.leaseToken, true)).toThrow(
    'Invalid task lease',
  )
  const fresh = bot.dmReply('!dm:local', '$dm', second.leaseToken)!
  expect(fresh.actionId).toBe(late.actionId)
  const pending = {
    id: 'reply1',
    kind: 'reply' as const,
    userId: '@alice:local',
    roomId: '!dm:local',
    inReplyTo: '$dm',
    body: 'Tilly OK',
    queuedAt: env.now(),
  }
  expect(() => env.activity.queueDm(pending, late.onQueue)).toThrow('Invalid task lease')
  expect(env.activity.dmDelivery(pending.id)).toBeNull()
  expect(env.activity.pendingDms()).toHaveLength(0)
  env.activity.queueDm(pending, fresh.onQueue)
  expect(env.activity.pendingDms()).toHaveLength(1)
  expect(bot.dmInFlight(first.jobId)).toBe(false)
  env.advance(800000)
  const resumed = env.make()
  expect(await resumed.run(turn)).toEqual({ status: 'completed' })
  expect(resumed.claim(retry.jobId, retry.claimToken).status).toBe('handled')
  expect(resumed.complete(second.jobId, second.leaseToken, { status: 'completed' })).toEqual({
    recorded: true,
  })
  expect(env.deliveries).toHaveLength(3)
})

it('limits slow image work to ten minutes from claim and preserves the probe lease', async () => {
  const env = setup()
  const bot = env.make()
  await expect(bot.probe()).rejects.toThrow('verification_pending')
  const probe = take(bot, env.deliveries[0]!)
  expect(probe.leaseUntil - env.now()).toBe(600000)
  expect(() => bot.extendDm(probe.jobId, probe.leaseToken)).toThrow('Invalid task lease')
  bot.complete(probe.jobId, probe.leaseToken, { status: 'completed' })
  const turn = socialTurn(true)
  await bot.run(turn)
  const pic = take(bot, env.deliveries.at(-1)!)
  expect(pic.leaseUntil - env.now()).toBe(180000)
  const end = env.now() + 600000
  env.advance(110000)
  expect(bot.extendDm(pic.jobId, pic.leaseToken).leaseUntil).toBe(end)
  env.advance(489999)
  expect(bot.extendDm(pic.jobId, pic.leaseToken).leaseUntil).toBe(end)
  await bot.run(turn)
  expect(env.deliveries).toHaveLength(2)
  env.advance(1)
  expect(() => bot.extendDm(pic.jobId, pic.leaseToken)).toThrow('Invalid task lease')
  await bot.run(turn)
  expect(env.deliveries).toHaveLength(3)
})

it('clears unclaimed webhook backoff on claim and backs off again if the retry goes unanswered', async () => {
  const env = setup()
  const bot = env.make()
  await verify(bot, env.deliveries)
  const turn = socialTurn()
  await bot.run(turn)
  env.advance(60000)
  await bot.run(turn)
  env.advance(120000)
  await bot.run(turn)
  const late = take(bot, env.deliveries.at(-1)!)
  env.advance(90000)
  await bot.run(turn)
  expect(env.deliveries).toHaveLength(5)
  expect(env.deliveries.at(-1)?.jobId).toBe(late.jobId)
  env.advance(59999)
  await bot.run(turn)
  expect(env.deliveries).toHaveLength(5)
  env.advance(1)
  await bot.run(turn)
  expect(env.deliveries).toHaveLength(6)
})

it.each([true, false])(
  'handles the queued introduction before waking GrokBot, delivery succeeds=%s',
  async (sent) => {
    const env = setup()
    const bot = env.make()
    await verify(bot, env.deliveries)
    const roomId = '!dm:local'
    const userId = '@person:local'
    env.activity.queueDm({
      kind: 'connection',
      id: 'intro',
      userId,
      roomId,
      body: 'private opening draft',
      queuedAt: env.now(),
    })
    env.activity.ingest({
      roomId,
      roomKind: 'dm',
      event_id: '$question',
      type: 'm.room.message',
      sender: userId,
      origin_server_ts: env.now(),
      content: { msgtype: 'm.text', body: 'Question?' },
    })
    const flushOpeningDms = vi.fn(async () => {
      if (sent) env.activity.confirmOpeningDm('intro', roomId, '$intro', env.now())
    })
    const start = () => new AgentRuntime(env.activity, bot, { now: env.now, flushOpeningDms })
    const scheduler = start()
    env.advance(60_000)
    await scheduler.tick()
    expect(flushOpeningDms).toHaveBeenCalledWith(userId)
    expect(env.deliveries).toHaveLength(1)
    env.advance(3100)
    await scheduler.tick()
    expect(env.deliveries).toHaveLength(1)
    env.advance(sent ? 12_000 : 27_000)
    await start().tick()
    expect(env.deliveries).toHaveLength(2)
    const wake = env.deliveries.at(-1)!
    expect(wake).not.toHaveProperty('openingDms')
    const claim = take(bot, wake)
    if (claim.work.type !== 'task') throw Error('Expected task')
    expect(claim.work.openingDms).toMatchObject([
      { pendingId: 'intro', status: sent ? 'sent' : 'queued' },
    ])
    expect(JSON.stringify(claim.work)).not.toContain('private opening draft')
    expect(claim.work.instructions).toContain('Never repeat an introduction')
  },
)
