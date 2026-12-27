import { createHash } from 'node:crypto'
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest'
import { onDiscussionRecovery, watchDiscussion } from './discussion-live'

const channel = vi.hoisted(() => ({
  on: vi.fn().mockReturnThis(),
  subscribe: vi.fn().mockReturnThis(),
  removeChannel: vi.fn(async () => {}),
  disconnect: vi.fn(),
  join: vi.fn(),
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    channel: channel.join.mockReturnValue(channel),
    removeChannel: channel.removeChannel,
    realtime: channel,
  }),
}))
const handles: (() => void)[] = []
let page: EventTarget & { hidden: boolean }
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.test')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_demo')
  page = Object.assign(new EventTarget(), { hidden: false })
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('crypto', {
    subtle: {
      digest: async (_: string, data: Uint8Array) => createHash('sha256').update(data).digest(),
    },
  })
})
afterEach(() => {
  for (const stop of handles.splice(0)) stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})
async function ready() {
  await vi.dynamicImportSettled()
  const state = channel.subscribe.mock.calls[0]![0]
  state('SUBSCRIBED')
  const send = (id: string) =>
    channel.on.mock.calls[0]![2]({
      payload: { key: createHash('sha256').update(id).digest('hex') },
    })
  return { state, send }
}
describe('live discussions', () => {
  it('shares a single private listener, coalesces bursts and only invalidates matching posts', async () => {
    const a = vi.fn(),
      b = vi.fn(),
      c = vi.fn(),
      fallback = vi.fn()
    handles.push(
      watchDiscussion('$one', a),
      watchDiscussion('$two', b),
      watchDiscussion('$one', c),
      onDiscussionRecovery(fallback),
    )
    const { send } = await ready()
    expect(channel.join).toHaveBeenCalledTimes(1)
    expect(channel.join).toHaveBeenCalledWith('heard:discussion:v1', { config: { private: true } })
    send('$one')
    send('$missing')
    send('$one')
    vi.advanceTimersByTime(50)
    expect(a).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(29950)
    expect(a).toHaveBeenCalledTimes(1)
    expect(c).toHaveBeenCalledTimes(1)
    expect(b).not.toHaveBeenCalled()
    expect(fallback).not.toHaveBeenCalled()
    send('$two')
    for (const stop of handles.splice(0)) stop()
    vi.advanceTimersByTime(300000)
    expect(b).not.toHaveBeenCalled()
    expect(channel.removeChannel).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('defers hidden traffic and reconciles a gap on reconnect', async () => {
    const update = vi.fn(),
      recover = vi.fn()
    handles.push(
      watchDiscussion('https://social.example/post/42', update),
      onDiscussionRecovery(recover),
    )
    const { send, state } = await ready()
    page.hidden = true
    send('https://social.example/post/42')
    vi.advanceTimersByTime(1000)
    expect(update).not.toHaveBeenCalled()
    page.hidden = false
    page.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(200)
    expect(update).toHaveBeenCalledTimes(1)
    state('CHANNEL_ERROR')
    vi.advanceTimersByTime(30000)
    expect(recover).toHaveBeenCalledTimes(1)
    state('SUBSCRIBED')
    expect(recover).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(30000)
    expect(recover).toHaveBeenCalledTimes(2)
  })
  it('retains a fallback without valid public browser credentials', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'not-publishable')
    const recover = vi.fn()
    handles.push(onDiscussionRecovery(recover))
    vi.advanceTimersByTime(30000)
    expect(recover).toHaveBeenCalledTimes(1)
    expect(channel.join).not.toHaveBeenCalled()
  })
})

it('joins before the first read and keeps its fallback running across repeated connection errors', async () => {
  const load = vi.fn()
  handles.push(onDiscussionRecovery(load, true))
  expect(load).not.toHaveBeenCalled()
  const { state } = await ready()
  expect(load).toHaveBeenCalledTimes(1)
  state('CHANNEL_ERROR')
  vi.advanceTimersByTime(18000)
  state('CHANNEL_ERROR')
  vi.advanceTimersByTime(12000)
  expect(load).toHaveBeenCalledTimes(2)
})

it('refreshes only the matching feed even before its first post', async () => {
  const load = vi.fn()
  handles.push(watchDiscussion('feed:first', load))
  const { send } = await ready()
  send('feed:second')
  vi.advanceTimersByTime(100)
  expect(load).not.toHaveBeenCalled()
  send('feed:first')
  vi.advanceTimersByTime(100)
  expect(load).toHaveBeenCalledOnce()
})

it('shares one standalone stream, filters and coalesces keys, and reloads after gaps', async () => {
  const close = vi.fn()
  const source = Object.assign(new EventTarget(), {
    close,
    readyState: 1,
    onopen: vi.fn(),
    onmessage: vi.fn(),
    onerror: vi.fn(),
  })
  const open = vi.fn(function () {
    return source
  })
  vi.stubEnv('HEARD_LIVE_STREAM', '1')
  vi.stubGlobal('EventSource', open)
  const feed = vi.fn(),
    post = vi.fn(),
    reload = vi.fn()
  handles.push(
    onDiscussionRecovery(reload, true),
    watchDiscussion('feed:test', feed),
    watchDiscussion('$one', post),
  )
  await Promise.resolve()
  source.onopen()
  expect(reload).toHaveBeenCalledOnce()
  expect(open).toHaveBeenCalledExactlyOnceWith('/api/activitypub/live')
  expect(channel.join).not.toHaveBeenCalled()
  for (const id of ['feed:test', 'feed:test', 'other'])
    source.onmessage({ data: createHash('sha256').update(id).digest('hex') })
  source.onmessage({ data: '$one' })
  vi.advanceTimersByTime(100)
  expect(feed).toHaveBeenCalledOnce()
  expect(post).not.toHaveBeenCalled()
  source.onerror()
  source.onopen()
  source.dispatchEvent(new Event('recover'))
  expect(reload).toHaveBeenCalledTimes(3)
  for (const stop of handles.splice(0)) stop()
  expect(close).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('catches a post committed while the first feed snapshot was in flight', async () => {
  const refresh = vi.fn()
  handles.push(onDiscussionRecovery(vi.fn(), true))
  const { send } = await ready()
  send('feed:late')
  handles.push(watchDiscussion('feed:late', refresh))
  await Promise.resolve()
  vi.advanceTimersByTime(100)
  expect(refresh).toHaveBeenCalledOnce()
})
