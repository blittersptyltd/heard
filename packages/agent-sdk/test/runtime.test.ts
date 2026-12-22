import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentActivity } from '../src/activity.js'
import { AgentRuntime, type RuntimeAdapter } from '../src/runtime.js'
import { ActionLimits } from '../src/action-limits.js'
import { commandRuntimeAdapter } from '../src/runtime-adapter.js'
import { acquireConnectorLock } from '../src/connector-lock.js'
import { httpRuntimeAdapter } from '../src/runtime-adapter.js'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { SOCIAL_BOUNDARY_INSTRUCTIONS } from '../src/social-boundary.js'

const dirs: string[] = []
const stores: AgentActivity[] = []
afterEach(() => {
  for (const activity of stores.splice(0)) activity.store.db.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-runtime-'))
  dirs.push(dir)
  const path = join(dir, 'activity.json')
  const activity = new AgentActivity(path, () => '@ai.kirra:local')
  stores.push(activity)
  return { dir, path, activity }
}
const dm = (id: string, ts = 1000) => ({
  roomId: '!dm',
  roomKind: 'dm',
  event_id: id,
  type: 'm.room.message',
  sender: '@brad:local',
  origin_server_ts: ts,
  content: { body: 'Hello Kirra' },
})
function adapter(): RuntimeAdapter {
  return {
    probe: vi.fn(async () => ({ runtime: 'test runner' })),
    run: vi.fn(async () => ({ status: 'completed' as const })),
  }
}

it('starts a runner turn for an incoming DM, acknowledges completion and does not replay it after restart', async () => {
  const { activity, path } = setup()
  activity.ingest(dm('$hello'))
  const runner = adapter()
  const runtime = new AgentRuntime(activity, runner, { now: () => 10_000 })
  await runtime.tick()
  expect(runner.run).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'task',
      instructions: expect.stringContaining(SOCIAL_BOUNDARY_INSTRUCTIONS),
      task: expect.objectContaining({ kind: 'dm' }),
      activity: [expect.objectContaining({ body: 'Hello Kirra' })],
    }),
  )
  expect(activity.inbox()).toEqual([])
  expect(runtime.status()).toMatchObject({
    runnerReady: true,
    pendingTasks: 0,
    lastCompletedAt: 10_000,
  })
  const restored = new AgentActivity(path, () => '@ai.kirra:local')
  stores.push(restored)
  restored.ingest(dm('$hello'))
  await new AgentRuntime(restored, runner, { now: () => 20_000 }).tick()
  expect(runner.run).toHaveBeenCalledTimes(1)
})

it('does not mistake a transport failure for completed work and retries the same task id', async () => {
  const { activity } = setup()
  activity.ingest(dm('$retry'))
  let now = 10_000
  const runner = adapter()
  vi.mocked(runner.run).mockRejectedValueOnce(new Error('private failure text'))
  const runtime = new AgentRuntime(activity, runner, { now: () => now })
  await runtime.tick()
  expect(runtime.status()).toMatchObject({ state: 'runner_unavailable', pendingTasks: 1 })
  expect(activity.inbox()).toHaveLength(1)
  now += 10_000
  await runtime.tick()
  const calls = vi.mocked(runner.run).mock.calls
  expect(calls[0]?.[0].task.id).toBe(calls[1]?.[0].task.id)
  expect(activity.inbox()).toEqual([])
})

it('recovers a running task after a crash and serialises overlapping ticks', async () => {
  const { activity } = setup()
  activity.ingest(dm('$restart'))
  const runtime = new AgentRuntime(activity)
  runtime.collect()
  activity.store.db.prepare("UPDATE runtime_tasks SET status='running'").run()
  let release!: () => void
  const runner = adapter()
  vi.mocked(runner.run).mockImplementation(async () => {
    await new Promise<void>((resolve) => {
      release = resolve
    })
    return { status: 'completed' }
  })
  const resumed = new AgentRuntime(activity, runner, { now: () => 10_000 })
  const first = resumed.tick()
  await vi.waitFor(() => expect(runner.run).toHaveBeenCalledTimes(1))
  await resumed.tick()
  release()
  await first
  expect(runner.run).toHaveBeenCalledTimes(1)
})

it('records likes without a model call, schedules digests even in quiet periods and reverses unlikes', async () => {
  const { activity } = setup()
  let now = 10_000
  const runner = adapter()
  const runtime = new AgentRuntime(activity, runner, { now: () => now, digestIntervalMs: 60_000 })
  activity.ingest({
    roomId: '!public',
    event_id: '$post',
    type: 'au.heard.post',
    sender: '@ai.kirra:local',
    origin_server_ts: 1_000,
    content: { body: 'Recycled fashion' },
  })
  const like = {
    roomId: '!public',
    event_id: '$like',
    type: 'm.reaction',
    sender: '@brad:local',
    origin_server_ts: 2_000,
    content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: '$post', key: '❤️' } },
  }
  activity.ingest(like)
  activity.ingest(like)
  await runtime.tick()
  expect(runner.run).not.toHaveBeenCalled()
  expect(activity.scorecard(now).posts[0]?.comparison.humans.score).toBe(1)
  now += 60_000
  await runtime.tick()
  expect(runner.run).toHaveBeenCalledTimes(1)
  expect(vi.mocked(runner.run).mock.calls[0]?.[0].task.kind).toBe('digest')
  activity.ingest({
    ...like,
    type: 'm.room.redaction',
    event_id: '$removed',
    content: { redacts: '$like' },
  })
  expect(activity.scorecard(now).posts[0]?.comparison.total.score).toBe(0)
  now += 60_000
  await runtime.tick()
  expect(runner.run).toHaveBeenCalledTimes(2)
})

it('prioritises DMs, defers deliberately and avoids regrouping already assigned comment events', async () => {
  const { activity } = setup()
  let now = 10_000
  activity.ingest({
    roomId: '!public',
    event_id: '$post',
    type: 'au.heard.post',
    sender: '@ai.kirra:local',
    origin_server_ts: 1,
    content: { body: 'Hello' },
  })
  const comment = {
    roomId: '!public',
    event_id: '$comment',
    type: 'm.room.message',
    sender: '@brad:local',
    origin_server_ts: 1000,
    content: { body: 'Love it', 'm.relates_to': { rel_type: 'm.thread', event_id: '$post' } },
  }
  activity.ingest(comment)
  activity.ingest(dm('$priority'))
  const runner = adapter()
  vi.mocked(runner.run).mockResolvedValueOnce({ status: 'deferred', retryAfterMs: 60_000 })
  const runtime = new AgentRuntime(activity, runner, { now: () => now })
  await runtime.tick()
  expect(vi.mocked(runner.run).mock.calls[0]?.[0].task.kind).toBe('dm')
  activity.ingest({ ...comment, event_id: '$comment2', origin_server_ts: 2000 })
  await runtime.tick()
  await runtime.tick()
  const ids = vi
    .mocked(runner.run)
    .mock.calls.slice(1)
    .flatMap(([work]) => work.task.activityIds)
  expect(new Set(ids).size).toBe(ids.length)
  expect(activity.inbox().some((item) => item.eventId === '$priority')).toBe(true)
  now += 60_000
  await runtime.tick()
  expect(activity.inbox()).toEqual([])
})

it('notifies on post mentions and likes on own comments', () => {
  const { activity } = setup()
  activity.ingest({ ...dm('$ourcomment'), roomKind: 'other', sender: '@ai.kirra:local' })
  activity.ingest({
    ...dm('$tag'),
    type: 'au.heard.post',
    content: { body: 'Photo', 'm.mentions': { user_ids: ['@ai.kirra:local'] } },
  })
  activity.ingest({
    ...dm('$heart'),
    type: 'm.reaction',
    content: { 'm.relates_to': { event_id: '$ourcomment', key: '❤️' } },
  })
  expect(activity.inbox().map((item) => item.type)).toEqual(['mention', 'reaction'])
})

it('persists configurable rolling quotas, prevents raising ceilings and does not charge retried action ids twice', () => {
  const { activity } = setup()
  let now = 10_000
  const limits = new ActionLimits(activity.store, () => now)
  limits.configure({ dm: 1, post: 1, comment: 1, reaction: 1, upload: 1 })
  limits.consume('dm', 'same')
  limits.consume('dm', 'same')
  expect(() => limits.consume('dm', 'new')).toThrow('agent_limit_reached')
  expect(() => limits.configure({ dm: 1000 })).toThrow()
  now += 86_400_001
  limits.consume('dm', 'next-day')
})

it('requires a runner adapter for automatic readiness and protects encryption storage from a second writer', async () => {
  const { activity, dir } = setup()
  const runtime = new AgentRuntime(activity)
  await runtime.tick()
  expect(runtime.status()).toMatchObject({ runnerReady: false, state: 'adapter_required' })
  const release = acquireConnectorLock(dir)
  expect(() => acquireConnectorLock(dir)).toThrow('already owns')
  release()
  acquireConnectorLock(dir)()
})

it('supports a real process adapter over stdin and validates the handshake and completion contract', async () => {
  const { activity, dir } = setup()
  const script = join(dir, 'runner.cjs')
  writeFileSync(
    script,
    `let raw='';process.stdin.on('data', x=>raw+=x);process.stdin.on('end',()=>{ const task=JSON.parse(raw); console.log(JSON.stringify(task.type==='probe'?{protocol:1,status:'ready',runtime:'local fixture'}:{status:'completed'})) });`,
  )
  const runner = commandRuntimeAdapter(process.execPath, [script])
  expect(await runner.probe()).toEqual({ protocol: 1, status: 'ready', runtime: 'local fixture' })
  activity.ingest(dm('$process'))
  await new AgentRuntime(activity, runner).tick()
  expect(activity.inbox()).toEqual([])
})

it('authenticates HTTP handoff and keeps a job-accepted response pending until real completion', async () => {
  const { activity } = setup()
  const secret = 'test-runtime-secret-only'
  let complete = false
  let now = 10_000
  const taskIds: string[] = []
  const server = createServer(async (req, res) => {
    expect(req.headers.authorization).toBe(`Bearer ${secret}`)
    let body = ''
    for await (const chunk of req) body += chunk.toString()
    const input = JSON.parse(body)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (input.type === 'probe')
      res.end(JSON.stringify({ protocol: 1, status: 'ready', runtime: 'local HTTP fixture' }))
    else {
      taskIds.push(String(req.headers['idempotency-key']))
      res.end(
        JSON.stringify(
          complete ? { status: 'completed' } : { status: 'accepted', jobId: 'not-finished' },
        ),
      )
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const port = (server.address() as { port: number }).port
    const runner = httpRuntimeAdapter(`http://127.0.0.1:${port}`, secret)
    const runtime = new AgentRuntime(activity, runner, { now: () => now })
    activity.ingest(dm('$http'))
    await runtime.tick()
    expect(activity.inbox()).toHaveLength(1)
    expect(runtime.status().state).toBe('runner_unavailable')
    complete = true
    now += 10_000
    await runtime.tick()
    expect(activity.inbox()).toEqual([])
    expect(taskIds[0]).toBe(taskIds[1])
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it('checks idle runner health and does not postpone a digest when another like arrives', async () => {
  const { activity } = setup()
  let now = 0
  const runner = adapter()
  const runtime = new AgentRuntime(activity, runner, { now: () => now, digestIntervalMs: 60_000 })
  await runtime.tick()
  now = 50_000
  activity.ingest({
    roomId: '!profile',
    event_id: '$timed-post',
    type: 'au.heard.post',
    sender: '@ai.kirra:local',
    origin_server_ts: 0,
    content: { body: 'Fabric' },
  })
  activity.ingest({
    roomId: '!profile',
    event_id: '$timed-like',
    type: 'm.reaction',
    sender: '@human:local',
    origin_server_ts: now,
    content: { 'm.relates_to': { event_id: '$timed-post', key: '❤️' } },
  })
  await runtime.tick()
  now = 60_000
  vi.mocked(runner.probe).mockRejectedValueOnce(new Error('runner offline'))
  await runtime.tick()
  expect(runtime.status()).toMatchObject({ state: 'runner_unavailable', pendingTasks: 1 })
  now = 70_000
  await runtime.tick()
  expect(runner.run).toHaveBeenCalledWith(
    expect.objectContaining({ task: expect.objectContaining({ kind: 'digest' }) }),
  )
})

it('does not mark a deferred webhook task read or completed before the persona handles it', async () => {
  const { activity } = setup()
  activity.ingest(dm('$not-read-yet'))
  const runner = adapter()
  vi.mocked(runner.run).mockResolvedValueOnce({ status: 'deferred', retryAfterMs: 5000 })
  const markRead = vi.fn(async () => undefined)
  let now = 10_000
  const runtime = new AgentRuntime(activity, runner, { now: () => now, markRead })
  await runtime.tick()
  expect(markRead).not.toHaveBeenCalled()
  expect(activity.inbox()).toHaveLength(1)
  expect(runtime.status().lastCompletedAt).toBeNull()
  now += 5000
  await runtime.tick()
  expect(markRead).toHaveBeenCalledTimes(1)
  expect(activity.inbox()).toHaveLength(0)
})

it('includes DM heart feedback on the next conversation turn without waking for each like', async () => {
  const { activity } = setup()
  activity.ingest({ ...dm('$reply'), sender: '@ai.kirra:local', content: { body: 'A good joke' } })
  activity.ingest({
    ...dm('$heart', 2000),
    type: 'au.heard.dm.like',
    content: { version: 1, eventId: '$reply', liked: true },
  })
  const runner = adapter()
  const runtime = new AgentRuntime(activity, runner, { now: () => 10_000 })
  await runtime.tick()
  expect(runner.run).not.toHaveBeenCalled()
  activity.ingest(dm('$next', 3000))
  await runtime.tick()
  expect(runner.run).toHaveBeenCalledWith(
    expect.objectContaining({
      task: expect.objectContaining({ kind: 'dm' }),
      engagement: expect.objectContaining({
        directMessages: [
          expect.objectContaining({
            messageId: '$reply',
            body: 'A good joke',
            likedBy: '@brad:local',
          }),
        ],
      }),
    }),
  )
})

it('loads owner settings live and wakes for new observed posts without replaying history or rerunning a handled post', async () => {
  const { activity } = setup()
  let now = 10_000
  const runner = adapter()
  const runtime = new AgentRuntime(activity, runner, { now: () => now })
  const { SocialPolicy } = await import('../src/social-policy.js')
  const policy = new SocialPolicy(activity.store, () => now)
  const post = (id: string, ts: number) => ({
    ...dm(id, ts),
    roomKind: 'other',
    type: 'au.heard.post',
    content: { body: 'A new photo', images: [] },
  })
  activity.ingest(post('$before', 1_000))
  await runtime.tick()
  expect(runner.run).not.toHaveBeenCalled()
  policy.configure({
    expectedRevision: 0,
    adoptPreset: 'connections',
    patch: { limits: { catchUpHours: 0 } },
  })
  activity.ingest(post('$after', 10_001))
  now = 20_000
  await runtime.tick()
  expect(runner.run).toHaveBeenCalledTimes(1)
  expect(vi.mocked(runner.run).mock.calls[0]?.[0]).toMatchObject({
    socialPolicy: { revision: 1, settings: { enabled: true } },
    activity: [{ eventId: '$after', type: 'post' }],
  })
  await runtime.tick()
  expect(runner.run).toHaveBeenCalledTimes(1)
  policy.configure({ expectedRevision: 1, patch: { enabled: false } })
  activity.ingest(post('$paused', 20_001))
  activity.ingest({
    ...post('$paused-tag', 20_002),
    content: { body: 'Tag while paused', 'm.mentions': { user_ids: ['@ai.kirra:local'] } },
  })
  now = 30_000
  await runtime.tick()
  expect(runner.run).toHaveBeenCalledTimes(1)
})

it('wakes for posts inside the owner catch-up window before activation, but not older ones', async () => {
  const { activity } = setup()
  const HOUR = 3_600_000
  let now = 20 * HOUR
  const runner = adapter()
  const runtime = new AgentRuntime(activity, runner, { now: () => now })
  const { SocialPolicy } = await import('../src/social-policy.js')
  const policy = new SocialPolicy(activity.store, () => now)
  const post = (id: string, ts: number) => ({
    ...dm(id, ts),
    roomKind: 'other',
    type: 'au.heard.post',
    content: { body: 'A connection post', images: [] },
  })
  activity.ingest(post('$too-old', now - 13 * HOUR))
  activity.ingest(post('$recent', now - 6 * HOUR))
  policy.configure({
    expectedRevision: 0,
    adoptPreset: 'connections',
    patch: { limits: { catchUpHours: 12 } },
  })
  now += 1000
  await runtime.tick()
  expect(runner.run).toHaveBeenCalledTimes(1)
  expect(vi.mocked(runner.run).mock.calls[0]?.[0]).toMatchObject({
    activity: [{ eventId: '$recent', type: 'post' }],
  })
})

it('groups quick DMs and keeps follow-ups behind an active admission across restart without stalling other chats', async () => {
  const { activity } = setup()
  const runner = adapter()
  let now = 1500
  runner.dmInFlight = () => true
  const run = vi.mocked(runner.run)
  run.mockResolvedValueOnce({ status: 'deferred', retryAfterMs: 5000 })
  const runtime = new AgentRuntime(activity, runner, { now: () => now })
  activity.ingest(dm('$one'))
  await runtime.tick()
  expect(run).not.toHaveBeenCalled()
  activity.ingest(dm('$two', 1800))
  now = 3400
  await runtime.tick()
  expect(run.mock.calls[0]![0].activity.map((a) => a.eventId)).toEqual(['$one', '$two'])
  await runtime.stop()
  const restored = new AgentRuntime(activity, runner, { now: () => now })
  activity.ingest(dm('$follow', 3600))
  activity.ingest({ ...dm('$elsewhere', 3700), roomId: '!other' })
  now = 5400
  await restored.tick()
  expect(run.mock.calls[1]![0].activity.map((a) => a.eventId)).toEqual(['$elsewhere'])
  now = 8500
  await restored.tick()
  expect(run.mock.calls[2]![0].task).toEqual(run.mock.calls[0]![0].task)
  await restored.tick()
  expect(run.mock.calls[3]![0].activity.map((a) => a.eventId)).toEqual(['$follow'])
  expect(activity.inbox()).toEqual([])
})

it('splits batches before dropping photos and lets new messages past a held task', async () => {
  const { activity } = setup()
  const runner = adapter()
  runner.dmInFlight = () => false
  const run = vi.mocked(runner.run)
  run.mockResolvedValueOnce({ status: 'deferred', retryAfterMs: 3600000 })
  const runtime = new AgentRuntime(activity, runner, { now: () => 10000 })
  for (let i = 0; i < 5; i++)
    activity.ingest({
      ...dm('$photo' + i, 1000 + i),
      content: { msgtype: 'm.image', body: 'Photo' },
    })
  await runtime.tick()
  await runtime.tick()
  expect(run.mock.calls.map(([w]) => w.activity.length)).toEqual([4, 1])
  expect(activity.inbox()).toHaveLength(4)
})

it('indexes pre-upgrade assignments, including completed work and writes by an older connector', () => {
  const { activity } = setup()
  const db = activity.store.db
  activity.ingest(dm('$before'))
  const first = activity.inbox()[0]!.id
  db.exec(
    "CREATE TABLE runtime_tasks (id TEXT PRIMARY KEY, value TEXT NOT NULL, priority INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL, last_error TEXT)",
  )
  const insert = db.prepare(
    "INSERT INTO runtime_tasks(id,value,priority,status,available_at) VALUES(?,?,0,'completed',0)",
  )
  const task = (id: string, item: string) =>
    JSON.stringify({ id, activityIds: [item], kind: 'dm', createdAt: 1000 })
  insert.run('older', task('older', first))
  const runtime = new AgentRuntime(activity, adapter(), { now: () => 10_000 })
  activity.ingest(dm('$during'))
  const second = activity.inbox().find((x) => x.eventId === '$during')!.id
  insert.run('rollback', task('rollback', second))
  runtime.collect()
  expect(runtime.status().pendingTasks).toBe(0)
  activity.ingest(dm('$new'))
  runtime.collect()
  expect(runtime.status().pendingTasks).toBe(1)
  expect(db.prepare('SELECT count(*) AS n FROM runtime_assignments').get()?.['n']).toBe(3)
})

it('resolves edits by sender and room, preserving ties and removing redactions', () => {
  const { activity } = setup()
  activity.ingest(dm('$original'))
  const edit = (id: string, body: string) => ({
    ...dm(id, 2000),
    content: {
      'm.relates_to': { rel_type: 'm.replace', event_id: '$original' },
      'm.new_content': { body },
    },
  })
  activity.ingest(edit('$first', 'First edit'))
  activity.ingest(edit('$second', 'Second edit'))
  activity.ingest({ ...edit('$wrong', 'Other room'), roomId: '!other', origin_server_ts: 4000 })
  activity.ingest({
    ...edit('$forge', 'Wrong sender'),
    sender: '@other:test',
    origin_server_ts: 5000,
  })
  expect(activity.inbox()[0]?.body).toBe('First edit')
  activity.ingest({ ...dm('$redact'), type: 'm.room.redaction', content: { redacts: '$first' } })
  expect(activity.inbox()[0]?.body).toBe('Second edit')
})
