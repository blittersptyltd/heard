import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { HeardAgent } from '../src/agent.js'
import type { InboxActivity } from '../src/activity.js'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'heard-typing-'))
  const agent = new HeardAgent({
    homeserverUrl: 'http://127.0.0.1:9',
    accessToken: 'test-only',
    storageDir: directory,
    logLevel: 'silent',
  })
  const typing = vi.spyOn(agent.client, 'setTyping').mockResolvedValue(undefined as never)
  cleanup.push(async () => {
    await agent.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return { agent, typing }
}

const item = (over: Partial<InboxActivity>): InboxActivity =>
  ({
    id: 'a',
    roomId: '!dm',
    eventId: '$e',
    type: 'dm',
    sender: '@ann:h',
    ts: 1,
    ...over,
  }) as InboxActivity

it('shows typing only in the conversations of a claimed turn and clears it on completion', () => {
  vi.useFakeTimers()
  const { agent, typing } = setup()
  agent.startReplyTyping(
    'job',
    [
      item({}),
      item({ roomId: '!group', type: 'message' }),
      item({ roomId: '!profile', type: 'comment', postId: '$p' }),
    ],
    Date.now() + 600_000,
  )
  expect(typing.mock.calls.map((c) => [c[0], c[1]])).toEqual([
    ['!dm', true],
    ['!group', true],
  ])
  typing.mockClear()
  vi.advanceTimersByTime(20_000)
  expect(typing).toHaveBeenCalledTimes(2)
  typing.mockClear()
  agent.stopReplyTyping('job')
  expect(typing.mock.calls.map((c) => [c[0], c[1]])).toEqual([
    ['!dm', false],
    ['!group', false],
  ])
  typing.mockClear()
  vi.advanceTimersByTime(60_000)
  expect(typing).not.toHaveBeenCalled()
})

it('stops renewing when the lease ends', () => {
  vi.useFakeTimers()
  const { agent, typing } = setup()
  agent.startReplyTyping('job', [item({})], Date.now() + 30_000)
  vi.advanceTimersByTime(40_000)
  expect(typing.mock.calls.at(-1)?.slice(0, 2)).toEqual(['!dm', false])
  typing.mockClear()
  vi.advanceTimersByTime(60_000)
  expect(typing).not.toHaveBeenCalled()
})

it('does nothing for a turn without conversation activity', () => {
  const { agent, typing } = setup()
  agent.startReplyTyping('job', [item({ type: 'post', postId: '$p' })], Date.now() + 1000)
  agent.stopReplyTyping('job')
  expect(typing).not.toHaveBeenCalled()
})

it('keeps a polled Social reply active without flicker until its extended lease expires', () => {
  vi.useFakeTimers()
  const { agent, typing } = setup()
  const poll = () => agent.startReplyTyping('dm:1', [item({})], Date.now() + 60_000, 'turn')
  poll()
  vi.advanceTimersByTime(2_000)
  poll()
  expect(typing).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(58_000)
  expect(typing.mock.calls.map((call) => call[1])).toEqual([true, true, true, true])
  vi.advanceTimersByTime(20_000)
  expect(typing.mock.calls.at(-1)?.slice(0, 2)).toEqual(['!dm', false])
})

it('does not clear a second reply in the same room when the first finishes', () => {
  const { agent, typing } = setup()
  agent.startReplyTyping('first', [item({})], Date.now() + 60_000, 'turn')
  agent.startReplyTyping('second', [item({})], Date.now() + 60_000, 'turn')
  agent.stopReplyTyping('first')
  expect(typing).not.toHaveBeenCalledWith('!dm', false)
  agent.stopReplyTyping('second')
  expect(typing).toHaveBeenLastCalledWith('!dm', false)
})
