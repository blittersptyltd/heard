import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { HermesSocialRuntime, parseSocialDecision } from '../src/hermes-social.js'
import { PersonaActions } from '../src/persona.js'
import type { HeardAgent } from '../src/agent.js'
import { AgentActivity } from '../src/activity.js'
import { AgentRuntime, type RuntimeWork } from '../src/runtime.js'
import type { HermesNativeClient } from '../src/hermes-native-client.js'

const paths: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const path of paths.splice(0)) rmSync(path, { recursive: true, force: true })
})
const decision = {
  status: 'reply',
  text: 'Hey! How was your day?',
  assessment: {
    interestAlignment: 0.8,
    conversationalRelevance: 1,
    friendliness: 1,
    personalityMatch: 1,
  },
}
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-social-test-'))
  paths.push(dir)
  const soulPath = join(dir, 'SOUL.md')
  writeFileSync(soulPath, 'You are Summer. Warm, witty and concise.')
  const values = new Map<string, unknown>()
  const agent = {
    userId: '@ai.summer:local',
    client: {},
    startReplyTyping: vi.fn(),
    stopReplyTyping: vi.fn(),
    activity: {
      store: {
        get: (key: string) => values.get(key),
        set: (key: string, value: unknown) => values.set(key, structuredClone(value)),
      },
    },
    history: vi.fn(async () => [
      { sender: '@human:local', ts: 1, body: 'Earlier conversation', eventId: '$earlier' },
      { sender: '@human:local', ts: 999, body: 'FUTURE MESSAGE', eventId: '$future' },
    ]),
  } as unknown as HeardAgent
  const hermes = {
    probeSocial: vi.fn(async () => undefined),
    socialVision: vi.fn(async () => true),
    submitSocialImages: vi
      .fn<HermesNativeClient['submitSocialImages']>()
      .mockResolvedValue({ run_id: '["social","admission"]', status: 'queued' }),
    socialSession: vi.fn(async () => 'social'),
    checkSocial: vi.fn(async () => 'social'),
    submit: vi
      .fn<HermesNativeClient['submit']>()
      .mockResolvedValue({ run_id: '["social","admission"]', status: 'queued' }),
    status: vi.fn(async () => ({
      run_id: '["social","admission"]',
      status: 'completed' as const,
      output: JSON.stringify(decision),
    })),
  }
  const send = vi
    .spyOn(PersonaActions.prototype, 'replyDm')
    .mockResolvedValue({ decision: 'reply', score: 1, reason: 'ok', status: 'scheduled' } as never)
  const config = { profile: 'summer', soulPath, appUrl: 'https://heard.test' }
  const runtime = new HermesSocialRuntime(agent, hermes, config)
  const work = {
    protocol: 1,
    type: 'task',
    task: { id: 'dm:1', kind: 'dm', activityIds: ['1'], createdAt: 2 },
    activity: [
      {
        id: '1',
        type: 'dm',
        roomId: '!dm:local',
        eventId: '$incoming',
        sender: '@human:local',
        ts: 2,
        body: 'Hello!',
      },
    ],
  } as RuntimeWork
  return { agent, hermes, send, config, runtime, work, values }
}
it('resumes the same admission after a restart and schedules only one reply', async () => {
  const f = fixture()
  expect(await f.runtime.run(f.work)).toEqual({ status: 'deferred', retryAfterMs: 2000 })
  const restarted = new HermesSocialRuntime(f.agent, f.hermes, f.config)
  expect(await restarted.run(f.work)).toEqual({ status: 'completed' })
  expect(await restarted.run(f.work)).toEqual({ status: 'completed' })
  expect(f.hermes.submit).toHaveBeenCalledTimes(1)
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({
      roomId: '!dm:local',
      eventId: '$incoming',
      text: decision.text,
      actionId: expect.stringMatching(/^hermes-social-.*:reply$/),
    }),
  )
  const prompt = f.hermes.submit.mock.calls[0]![1]
  expect(prompt).toContain('Earlier conversation')
  expect(prompt).not.toContain('FUTURE MESSAGE')
})
it('does not submit if Hermes cannot verify isolation', async () => {
  const f = fixture()
  f.hermes.checkSocial.mockRejectedValue(new Error('permission_denied'))
  await expect(f.runtime.run(f.work)).rejects.toThrow('permission_denied')
  expect(f.hermes.submit).not.toHaveBeenCalled()
  expect(f.send).not.toHaveBeenCalled()
})
it.each(['', '{truncated', '{"status":"reply","text":"unassessed"}'])(
  'durably skips invalid completed output %j without publishing or retaining the prompt',
  async (output) => {
    const f = fixture()
    await f.runtime.run(f.work)
    f.hermes.status.mockResolvedValueOnce({
      run_id: '["social","admission"]',
      status: 'completed',
      output,
    })
    expect(await f.runtime.run(f.work)).toEqual({ status: 'skipped' })
    expect(f.runtime.details().heldTasks).toBe(0)
    expect(f.agent.stopReplyTyping).toHaveBeenCalledWith('hermes-social:dm:1')
    expect(f.values.get('hermes-social:dm:1')).toEqual({
      done: 'skipped',
      reason: 'invalid_output',
    })
    const restarted = new HermesSocialRuntime(f.agent, f.hermes, f.config)
    expect(await restarted.run(f.work)).toEqual({ status: 'skipped' })
    expect(f.hermes.submit).toHaveBeenCalledOnce()
    expect(f.hermes.status).toHaveBeenCalledOnce()
    expect(f.send).not.toHaveBeenCalled()
  },
)
it('acknowledges only the skipped batch and processes its waiting follow-up once', async () => {
  const f = fixture()
  const activity = new AgentActivity(
    join(dirname(f.config.soulPath), 'activity.json'),
    () => '@ai.summer:local',
  )
  const agent = Object.assign(f.agent, { activity })
  const social = new HermesSocialRuntime(agent, f.hermes, f.config)
  let now = 10_000
  const scheduler = new AgentRuntime(activity, social, { now: () => now })
  const receive = (id: string, ts: number) =>
    activity.ingest({
      roomId: '!dm:local',
      roomKind: 'dm',
      event_id: id,
      type: 'm.room.message',
      sender: '@human:local',
      origin_server_ts: ts,
      content: { body: 'Hello' },
    })
  try {
    receive('$first', 1000)
    await scheduler.tick()
    expect(f.hermes.submit).toHaveBeenCalledOnce()
    receive('$next', now)
    f.hermes.status.mockResolvedValueOnce({
      run_id: '["social","admission"]',
      status: 'completed',
      output: '{}',
    })
    now += 3000
    await scheduler.tick()
    expect(f.send).not.toHaveBeenCalled()
    expect(activity.inbox().map((item) => item.eventId)).toEqual(['$next'])
    await scheduler.tick()
    now += 3000
    await scheduler.tick()
    expect(activity.inbox()).toEqual([])
    expect(scheduler.status().pendingTasks).toBe(0)
    expect(f.hermes.submit).toHaveBeenCalledTimes(2)
    expect(f.send).toHaveBeenCalledOnce()
    expect(f.send).toHaveBeenCalledWith(expect.objectContaining({ eventId: '$next' }))
  } finally {
    await scheduler.stop()
    activity.store.db.close()
  }
})
it('does not repeat an uncertain native turn', async () => {
  const f = fixture()
  await f.runtime.run(f.work)
  f.hermes.status.mockResolvedValue({
    run_id: '["social","admission"]',
    status: 'running',
    progress: 'uncertain',
  } as never)
  expect((await f.runtime.run(f.work)).status).toBe('deferred')
  expect((await f.runtime.run(f.work)).status).toBe('deferred')
  expect(f.runtime.details().heldTasks).toBe(1)
  expect(f.hermes.submit).toHaveBeenCalledTimes(1)
  expect(f.send).not.toHaveBeenCalled()
})
it('preserves unsupported activity instead of silently acknowledging it', async () => {
  const f = fixture()
  f.work.task.kind = 'engagement'
  expect((await f.runtime.run(f.work)).status).toBe('deferred')
  expect(f.hermes.socialSession).not.toHaveBeenCalled()
})
it('honours a deliberate skip and policy deferral', async () => {
  const f = fixture()
  await f.runtime.run(f.work)
  f.send.mockResolvedValue({ decision: 'defer' } as never)
  expect((await f.runtime.run(f.work)).status).toBe('deferred')
  f.send.mockResolvedValue({ decision: 'reply' } as never)
  expect((await f.runtime.run(f.work)).status).toBe('completed')
  expect(f.hermes.submit).toHaveBeenCalledTimes(1)
})
it('accepts fenced JSON but refuses raw prose and oversized output', () => {
  expect(parseSocialDecision('```json\n{"status":"skip"}\n```')).toEqual({ status: 'skip' })
  expect(() => parseSocialDecision('Hello!')).toThrow()
  expect(() =>
    parseSocialDecision(JSON.stringify({ ...decision, text: 'a'.repeat(6001) })),
  ).toThrow()
})

it('uses a smaller history and identity budget for local models while retaining the incoming DM', async () => {
  const f = fixture()
  const { writeFile } = await import('node:fs/promises')
  await writeFile(f.config.soulPath, 'X'.repeat(3000) + 'end-of-identity')
  const runtime = new HermesSocialRuntime(f.agent, f.hermes, {
    ...f.config,
    modelProfile: 'local-small',
  })
  await runtime.run(f.work)
  expect(f.agent.history).toHaveBeenCalledWith('!dm:local', 4)
  const prompt = f.hermes.submit.mock.calls[0]![1]
  expect(prompt).toContain('Hello!')
  expect(prompt).not.toContain('end-of-identity')
})

it('signals typing across model polls and clears it when the reply is scheduled', async () => {
  const f = fixture()
  await f.runtime.run(f.work)
  expect(f.agent.startReplyTyping).toHaveBeenCalledWith(
    'hermes-social:dm:1',
    f.work.activity,
    expect.any(Number),
    'turn',
  )
  expect(f.agent.stopReplyTyping).not.toHaveBeenCalled()
  await f.runtime.run(f.work)
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(f.agent.stopReplyTyping).toHaveBeenCalledWith('hermes-social:dm:1')
})

it('clears typing on a failed poll and never signals for feed work', async () => {
  const f = fixture()
  f.work.task.kind = 'engagement'
  await f.runtime.run(f.work)
  expect(f.agent.startReplyTyping).not.toHaveBeenCalled()
  f.work.task.kind = 'dm'
  await f.runtime.run(f.work)
  f.hermes.status.mockRejectedValueOnce(new Error('unreachable'))
  await expect(f.runtime.run(f.work)).rejects.toThrow('unreachable')
  expect(f.agent.stopReplyTyping).toHaveBeenCalledWith('hermes-social:dm:1')
})

it('does not keep typing through a policy delay or start it for a saved decision', async () => {
  const f = fixture()
  await f.runtime.run(f.work)
  f.send.mockResolvedValue({ decision: 'defer' } as never)
  await f.runtime.run(f.work)
  expect(f.agent.stopReplyTyping).toHaveBeenCalledWith('hermes-social:dm:1')
  vi.mocked(f.agent.startReplyTyping).mockClear()
  await f.runtime.run(f.work)
  expect(f.agent.startReplyTyping).not.toHaveBeenCalled()
})

function photoFixture() {
  const f = fixture()
  const item = f.work.activity[0]!
  item.images = [0, 1].map((imageIndex) => ({
    roomId: item.roomId,
    eventId: item.eventId,
    imageIndex,
  }))
  const check = vi
    .spyOn(PersonaActions.prototype, 'requireIncomingDm')
    .mockResolvedValue({ sender: item.sender } as never)
  const read = vi
    .fn<HeardAgent['readImage']>()
    .mockResolvedValue({ bytes: Buffer.from('private pixels') } as never)
  f.agent.readImage = read
  return { ...f, item, check, read }
}
it('submits only current DM photos once, without copying pixels into checkpoints', async () => {
  const f = photoFixture()
  f.item.images!.unshift(
    { roomId: '!other', eventId: '$incoming', imageIndex: 0 },
    { roomId: '!dm:local', eventId: '$old', imageIndex: 1 },
  )
  const runtime = new HermesSocialRuntime(f.agent, f.hermes, {
    ...f.config,
    modelProfile: 'local-small',
  })
  await runtime.run(f.work)
  await f.runtime.run(f.work)
  expect(f.check).toHaveBeenCalledWith('!dm:local', '$incoming')
  expect(f.read).toHaveBeenCalledTimes(2)
  expect(f.read).toHaveBeenLastCalledWith(
    '!dm:local',
    '$incoming',
    1,
    false,
    16 * 1024 * 1024 - 14,
    '@human:local',
  )
  expect(f.hermes.submit).not.toHaveBeenCalled()
  expect(f.hermes.submitSocialImages).toHaveBeenCalledTimes(1)
  expect(f.hermes.submitSocialImages).toHaveBeenCalledWith(
    'social',
    'summer',
    expect.stringContaining('Hello!'),
    expect.any(String),
    [Buffer.from('private pixels'), Buffer.from('private pixels')],
    true,
  )
  expect(JSON.stringify([...f.values])).not.toContain('private pixels')
  expect(f.send).toHaveBeenCalledTimes(1)
})
it('keeps a non-vision turn text-only without fetching any photos', async () => {
  const f = photoFixture()
  f.hermes.socialVision.mockResolvedValue(false)
  await f.runtime.run(f.work)
  expect(f.read).not.toHaveBeenCalled()
  expect(f.hermes.submitSocialImages).not.toHaveBeenCalled()
  expect(f.hermes.submit).toHaveBeenCalledOnce()
})
it('refuses an unauthorised photo before download or submission', async () => {
  const f = photoFixture()
  f.check.mockRejectedValue(new Error('blocked'))
  await expect(f.runtime.run(f.work)).rejects.toThrow('blocked')
  expect(f.read).not.toHaveBeenCalled()
  expect(f.hermes.submitSocialImages).not.toHaveBeenCalled()
  expect(f.hermes.submit).not.toHaveBeenCalled()
})
it('bounds the number of reads and falls back to text for removed photos', async () => {
  const f = photoFixture()
  f.item.images = Array.from({ length: 6 }, (_, imageIndex) => ({
    roomId: f.item.roomId,
    eventId: f.item.eventId,
    imageIndex,
  }))
  f.read.mockRejectedValue(new Error('redacted'))
  await f.runtime.run(f.work)
  expect(f.read).toHaveBeenCalledTimes(4)
  expect(f.hermes.submitSocialImages).not.toHaveBeenCalled()
  expect(f.hermes.submit).toHaveBeenCalledOnce()
})

it('accepts only a single validated final decision and never includes the preamble', () => {
  expect(parseSocialDecision('Extra text.\n' + JSON.stringify(decision))).toMatchObject({
    text: decision.text,
  })
  for (const output of [
    JSON.stringify(decision) + ' trailing',
    JSON.stringify(decision) + JSON.stringify(decision),
    'draft {"status":"reply","text":"unassessed"}',
  ])
    expect(() => parseSocialDecision(output)).toThrow()
})
it('uses one fresh isolated attempt for plain output and skips a second failure', async () => {
  const f = fixture()
  f.hermes.status.mockResolvedValue({
    run_id: '["social","admission"]',
    status: 'completed',
    output: 'raw answer',
  })
  await f.runtime.run(f.work)
  await f.runtime.run(f.work)
  const restarted = new HermesSocialRuntime(f.agent, f.hermes, f.config)
  expect((await restarted.run(f.work)).status).toBe('deferred')
  expect((await restarted.run(f.work)).status).toBe('skipped')
  expect((await restarted.run(f.work)).status).toBe('skipped')
  expect(restarted.details().heldTasks).toBe(0)
  expect(f.hermes.submit).toHaveBeenCalledTimes(2)
  expect(f.hermes.submit.mock.calls[1]![2]).toBe(f.hermes.submit.mock.calls[0]![2] + '-format')
  expect(f.hermes.submit.mock.calls[1]![1]).not.toContain('raw answer')
  expect(f.hermes.socialSession).toHaveBeenCalledTimes(2)
  expect(f.send).not.toHaveBeenCalled()
  expect(restarted.dmInFlight(f.work.task.id)).toBe(false)
})
it('combines a photo with a follow-up and targets the latest message once', async () => {
  const f = photoFixture()
  f.work.activity.push({
    ...f.item,
    id: '2',
    eventId: '$follow',
    ts: 4,
    body: 'Compare them',
    images: [],
  })
  f.work.task.activityIds.push('2')
  await f.runtime.run(f.work)
  expect(f.runtime.dmInFlight(f.work.task.id)).toBe(true)
  const prompt = f.hermes.submitSocialImages.mock.calls[0]![2]
  expect(prompt).toContain('Compare them')
  expect(prompt.indexOf('Hello!')).toBeLessThan(prompt.indexOf('Compare them'))
  expect(f.read).toHaveBeenCalledTimes(2)
  await f.runtime.run(f.work)
  expect(f.send).toHaveBeenCalledOnce()
  expect(f.send).toHaveBeenCalledWith(expect.objectContaining({ eventId: '$follow' }))
})

it('shows Hermes the confirmed opening message without pulling in the next incoming turn', async () => {
  const f = fixture()
  f.work.openingDms = [
    { pendingId: 'intro', queuedAt: 1, sentAt: 3, eventId: '$intro', status: 'sent' },
  ]
  const roomId = '!dm:local'
  vi.mocked(f.agent.history).mockResolvedValue([
    {
      mentioned: false,
      roomId,
      eventId: '$intro',
      sender: f.agent.userId,
      ts: 3,
      body: 'Welcome to the chat!',
    },
    {
      mentioned: false,
      roomId,
      eventId: '$later',
      sender: '@human:local',
      ts: 4,
      body: 'Next turn',
    },
  ])
  await f.runtime.run(f.work)
  const prompt = f.hermes.submit.mock.calls[0]![1]
  expect(prompt).toContain('Welcome to the chat!')
  expect(prompt).toContain('Do not repeat a greeting')
  expect(prompt).not.toContain('Next turn')
})
