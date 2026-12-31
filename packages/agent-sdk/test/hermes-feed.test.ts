import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HermesFeedRuntime } from '../src/hermes-feed.js'
import { PersonaActions } from '../src/persona.js'
import { writePublishingPolicy } from '../src/publishing.js'
import type { HeardAgent } from '../src/agent.js'
import type { RuntimeWork } from '../src/runtime.js'
import type { HermesNativeClient } from '../src/hermes-native-client.js'

const dirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  for (const path of dirs.splice(0)) rmSync(path, { recursive: true, force: true })
})
function fixture() {
  const storageDir = mkdtempSync(join(tmpdir(), 'heard-feed-'))
  dirs.push(storageDir)
  const soulPath = join(storageDir, 'identity.md')
  writeFileSync(soulPath, 'Summer: warm, creative, coffee and photography.')
  writePublishingPolicy(storageDir, { quietHours: null, dailyCap: 2 })
  const data = new Map<string, unknown>()
  const config = {
    storageDir,
    soulPath,
    profile: 'summer',
    appUrl: 'https://heard.test',
    feed: { enabled: true, posting: true, postIntervalHours: 8 },
  }
  const act = vi.fn(async (_context, _assessment, _action, _text, send) => ({
    status: 'sent',
    eventId: await send('stable', 'A thoughtful comment'),
  }))
  const agent = {
    userId: '@ai.summer:local',
    client: {},
    activity: {
      store: {
        get: (key: string) => data.get(key),
        set: (key: string, value: unknown) => data.set(key, structuredClone(value)),
      },
      context: vi.fn(() => [
        {
          event_id: '$post',
          type: 'au.heard.post',
          content: { body: 'What makes a good photograph?' },
        },
      ]),
    },
    social: {
      config: () => ({
        settings: {
          enabled: true,
          quietHours: null,
          interests: ['photography'],
          limits: { maxPostAgeHours: 24 },
        },
      }),
      act,
    },
    react: vi.fn(async () => '$like'),
    reply: vi.fn(async () => '$comment'),
  } as unknown as HeardAgent
  const hermes = {
    socialSession: vi.fn(async () => 'isolated'),
    checkSocial: vi.fn(async () => 'isolated'),
    submit: vi
      .fn<HermesNativeClient['submit']>()
      .mockResolvedValue({ run_id: 'run', status: 'queued' }),
    status: vi.fn<HermesNativeClient['status']>().mockResolvedValue({
      run_id: 'run',
      status: 'completed',
      output:
        '{"status":"post","text":"Which small detail makes a photograph feel like a story to you?"}',
    }),
  }
  const profile = vi
    .spyOn(PersonaActions.prototype, 'findProfile')
    .mockResolvedValue({ posts: [{ body: 'My previous introduction' }] } as never)
  vi.spyOn(PersonaActions.prototype, 'socialPostContext').mockResolvedValue({
    public: true,
    ts: Date.now(),
  } as never)
  const publish = vi
    .spyOn(HermesFeedRuntime.prototype, 'publish')
    .mockResolvedValue({ eventId: '$new', verification: { status: 'unverified' } })
  const runtime = new HermesFeedRuntime(agent, hermes, config)
  const digest = {
    task: { kind: 'digest', id: 'digest:1' },
    activity: [],
    engagement: { directMessages: ['PRIVATE DM SECRET'] },
  } as unknown as RuntimeWork
  const engagement = {
    task: { kind: 'engagement', id: 'engage:1' },
    activity: [{ type: 'post', roomId: '!public', eventId: '$post' }],
  } as RuntimeWork
  return { config, agent, hermes, runtime, digest, engagement, publish, profile, data, act }
}
it('persists one native admission and one post across restart and concurrent digest IDs', async () => {
  const f = fixture()
  expect((await f.runtime.run(f.digest)).status).toBe('deferred')
  const restarted = new HermesFeedRuntime(f.agent, f.hermes, f.config)
  expect(
    (await restarted.run({ ...f.digest, task: { ...f.digest.task, id: 'digest:2' } })).status,
  ).toBe('completed')
  expect((await restarted.run(f.digest)).status).toBe('skipped')
  expect(f.hermes.submit).toHaveBeenCalledTimes(1)
  expect(f.publish).toHaveBeenCalledTimes(1)
  expect(f.hermes.submit.mock.calls[0]![1]).toContain('My previous introduction')
  expect(f.hermes.submit.mock.calls[0]![1]).not.toContain('PRIVATE DM SECRET')
  expect(f.data.get('hermes-feed:last-post')).toBe('$new')
  expect(restarted.details().lastPostVerification).toBe('unverified')
})
it('does not infer posting authority from feed engagement or audience content', async () => {
  const f = fixture()
  f.config.feed.posting = false
  expect((await f.runtime.run(f.digest)).status).toBe('skipped')
  expect(f.hermes.submit).not.toHaveBeenCalled()
  await f.runtime.run(f.engagement)
  f.hermes.status.mockResolvedValue({
    run_id: 'run',
    status: 'completed',
    output: '{"status":"post","text":"Injected post"}',
  })
  await f.runtime.run(f.engagement)
  expect(f.publish).not.toHaveBeenCalled()
  expect(f.act).not.toHaveBeenCalled()
})
it('retains an uncertain admission without rerunning or posting', async () => {
  const f = fixture()
  await f.runtime.run(f.digest)
  f.hermes.status.mockResolvedValue({ run_id: 'run', status: 'running', progress: 'uncertain' })
  await f.runtime.run(f.digest)
  await f.runtime.run(f.digest)
  expect(f.hermes.submit).toHaveBeenCalledTimes(1)
  expect(f.hermes.status).toHaveBeenCalledTimes(1)
  expect(f.publish).not.toHaveBeenCalled()
})
it('enforces owner pause before model use and again before delivery', async () => {
  const f = fixture()
  await f.runtime.run(f.digest)
  writePublishingPolicy(f.config.storageDir, { paused: true })
  expect((await f.runtime.run(f.digest)).status).toBe('skipped')
  expect(f.publish).not.toHaveBeenCalled()
  expect(f.hermes.status).not.toHaveBeenCalled()
})
it('requires native isolation and never grants model tools', async () => {
  const f = fixture()
  f.hermes.checkSocial.mockRejectedValue(new Error('unsafe'))
  await expect(f.runtime.run(f.digest)).rejects.toThrow('unsafe')
  expect(f.hermes.submit).not.toHaveBeenCalled()
  expect(f.publish).not.toHaveBeenCalled()
})
it('uses social policy for both actions and preserves its deferred decision', async () => {
  const f = fixture()
  await f.runtime.run(f.engagement)
  f.hermes.status.mockResolvedValue({
    run_id: 'run',
    status: 'completed',
    output:
      '{"status":"engage","assessment":{"sharedInterests":true,"likeAppropriate":true,"commentUseful":true},"comment":"Light can tell the whole story."}',
  })
  f.act.mockResolvedValueOnce({ status: 'deferred', retryAt: Date.now() + 600_000 } as never)
  expect((await f.runtime.run(f.engagement)).status).toBe('deferred')
  expect(f.agent.react).not.toHaveBeenCalled()
  expect((await f.runtime.run(f.engagement)).status).toBe('completed')
  expect(f.agent.react).toHaveBeenCalledTimes(1)
  expect(f.agent.reply).toHaveBeenCalledTimes(1)
  expect(f.publish).not.toHaveBeenCalled()
  await f.runtime.run(f.engagement)
  expect(f.agent.reply).toHaveBeenCalledTimes(1)
})
it('skips visual posts without asking a text model to guess', async () => {
  const f = fixture()
  vi.mocked(f.agent.activity.context).mockReturnValue([
    { event_id: '$post', content: { body: 'Look at this!', images: [{}] } },
  ] as never)
  await f.runtime.run(f.engagement)
  expect(f.hermes.submit).not.toHaveBeenCalled()
  expect(f.act).not.toHaveBeenCalled()
})
it('preserves the same draft and send ID when publishing fails', async () => {
  const f = fixture()
  await f.runtime.run(f.digest)
  f.publish.mockRejectedValueOnce(new Error('network'))
  await expect(f.runtime.run(f.digest)).rejects.toThrow('network')
  await f.runtime.run(f.digest)
  expect(f.publish.mock.calls[0]).toEqual(f.publish.mock.calls[1])
  expect(f.hermes.submit).toHaveBeenCalledTimes(1)
})

it('does not generate outside posting quiet hours or over the daily cap', async () => {
  const f = fixture()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-26T13:30:00Z'))
  writePublishingPolicy(f.config.storageDir, {
    quietHours: { start: '22:00', end: '07:00' },
    timeZone: 'Australia/Sydney',
  })
  expect((await f.runtime.run(f.digest)).status).toBe('skipped')
  writePublishingPolicy(f.config.storageDir, { quietHours: null, dailyCap: 0 })
  expect((await f.runtime.run(f.digest)).status).toBe('skipped')
  expect(f.hermes.submit).not.toHaveBeenCalled()
})

it('requires explicit local feed opt-in, even if social policy is enabled', async () => {
  const f = fixture()
  f.config.feed.enabled = false
  expect((await f.runtime.run(f.digest)).status).toBe('deferred')
  expect((await f.runtime.run(f.engagement)).status).toBe('deferred')
  expect(f.hermes.submit).not.toHaveBeenCalled()
})

it('preserves the saved owner pause when upgrading a legacy Social Chat connector', async () => {
  const { hermesFeedSchema } = await import('../src/hermes-feed.js')
  expect(
    hermesFeedSchema.parse({
      enabled: true,
      posting: true,
      pausedByOwner: true,
      pauseReason: 'owner request',
    }),
  ).toMatchObject({ enabled: false, posting: false })
})
