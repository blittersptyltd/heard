import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { HermesControl } from '../src/hermes-control.js'
import { LocalStore } from '../src/local-store.js'
import type { HermesRun } from '../src/hermes-client.js'

const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((fn) => fn()))
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-followups-'))
  const store = new LocalStore(join(dir, 'state.db'))
  cleanup.push(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  let now = 10_000
  let state: HermesRun = { run_id: 'original', status: 'running' }
  const hermes = {
    probe: vi.fn(async () => {}),
    botSession: vi.fn(async () => 'session'),
    submit: vi.fn(async () => state),
    status: vi.fn(async () => state),
    cancel: vi.fn(async () => {
      state = { ...state, status: 'interrupted' }
      return state
    }),
  }
  const room = {
    authorised: vi.fn(async () => true),
    send: vi.fn(async () => {}),
    feedback: vi.fn(async () => {}),
  }
  const config = {
    ownerUserId: '@brad:test',
    roomId: '!private:test',
    sessionId: 'session',
    profile: 'default',
    gatewayUrl: 'file:///test',
    activatedAt: 1,
  }
  const make = () => new HermesControl(store, config, hermes, room, () => now, 1500)
  const message = (id: string, body: string, extra = {}) => ({
    eventId: id,
    body,
    roomId: config.roomId,
    sender: config.ownerUserId,
    ts: now,
    ...extra,
  })
  return {
    hermes,
    room,
    make,
    message,
    advance: (ms: number) => {
      now += ms
    },
    state: (run: HermesRun) => {
      state = run
    },
  }
}
it('batches a rapid correction into one request and acknowledges both bubbles', async () => {
  const x = setup(),
    c = x.make()
  const first = x.message('$one', 'Create a character for Nina')
  c.accept(first)
  await c.tick()
  expect(x.hermes.submit).not.toHaveBeenCalled()
  x.advance(800)
  const correction = x.message('$two', 'I mean Nova')
  c.accept(correction)
  await c.tick()
  x.advance(1500)
  x.state({ run_id: 'combined', status: 'completed', output: 'Nova created' })
  await c.tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  const call = x.hermes.submit.mock.calls[0] as unknown as unknown[]
  expect(call[1]).toContain('Create a character for Nina')
  expect(call[1]).toContain('I mean Nova')
  expect(x.room.feedback).toHaveBeenCalledWith('done', '$one')
  expect(x.room.feedback).toHaveBeenCalledWith('done', '$two')
  const restarted = x.make()
  restarted.accept(first)
  restarted.accept(correction)
  await restarted.tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
})
it('stops only the original admission and waits for confirmed settlement before replacement', async () => {
  const x = setup(),
    c = x.make()
  c.accept(x.message('$one', 'Create Nina'))
  x.advance(1500)
  await c.tick()
  c.accept(x.message('$two', 'I mean Nova'))
  x.hermes.cancel.mockImplementation(async () => ({ run_id: 'original', status: 'running' }))
  await c.tick()
  expect(x.hermes.cancel).toHaveBeenCalledWith('original')
  await x.make().tick()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  expect(x.hermes.cancel).toHaveBeenCalledOnce()
  x.state({ run_id: 'original', status: 'interrupted' })
  await x.make().tick()
  x.advance(1500)
  x.state({ run_id: 'replacement', status: 'completed', output: 'Nova' })
  await x.make().tick()
  expect(x.hermes.submit).toHaveBeenCalledTimes(2)
  const calls = x.hermes.submit.mock.calls as unknown as unknown[][]
  expect(calls[1]![2]).not.toBe(calls[0]![2])
  expect(calls[1]![1]).toContain('do not repeat them')
  expect(calls[1]![1]).toContain('Create Nina')
  expect(calls[1]![1]).toContain('I mean Nova')
  expect(x.room.send).toHaveBeenCalledOnce()
})
it('does not rerun the first instruction if it completed before cancellation', async () => {
  const x = setup(),
    c = x.make()
  c.accept(x.message('$one', 'Create Nina'))
  x.advance(1500)
  await c.tick()
  c.accept(x.message('$two', 'I mean Nova'))
  x.hermes.cancel.mockImplementation(async () => {
    const run: HermesRun = { run_id: 'original', status: 'completed', output: 'First result' }
    x.state(run)
    return run
  })
  await c.tick()
  await c.tick()
  expect(x.room.send).toHaveBeenCalledWith('First result', expect.any(String))
  x.advance(1500)
  await c.tick()
  expect((x.hermes.submit.mock.calls as unknown as unknown[][])[1]![1]).toBe('I mean Nova')
})
it('recovers a lost cancel acknowledgement by polling, without cancelling twice', async () => {
  const x = setup(),
    c = x.make()
  c.accept(x.message('$one', 'First'))
  x.advance(1500)
  await c.tick()
  c.accept(x.message('$two', 'Correction'))
  x.hermes.cancel.mockImplementation(async () => {
    x.state({ run_id: 'original', status: 'interrupted' })
    throw new Error('offline')
  })
  await c.tick()
  await x.make().tick()
  x.advance(1500)
  x.state({ run_id: 'combined', status: 'completed', output: 'Done' })
  await x.make().tick()
  expect(x.hermes.cancel).toHaveBeenCalledOnce()
  expect(x.hermes.submit).toHaveBeenCalledTimes(2)
})
it('does not cancel unknown execution or bypass a permission change', async () => {
  const x = setup(),
    c = x.make()
  c.accept(x.message('$one', 'First'))
  x.advance(1500)
  await c.tick()
  c.accept(x.message('$two', 'Correction'))
  x.state({ run_id: 'original', status: 'running', progress: 'uncertain' })
  await c.tick()
  expect(x.hermes.cancel).not.toHaveBeenCalled()
  x.state({ run_id: 'original', status: 'running' })
  x.room.authorised.mockResolvedValue(false)
  await c.tick()
  expect(x.hermes.cancel).not.toHaveBeenCalled()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
})
for (const extra of [
  { imageCount: 1 },
  { separateRequest: true },
  { sessionAction: { expectedSession: 'session' } },
  { unsupportedMedia: true },
]) {
  it(`keeps attachment and command/session boundaries separate: ${JSON.stringify(extra)}`, async () => {
    const x = setup(),
      c = x.make()
    c.accept(x.message('$one', 'First'))
    x.advance(1500)
    await c.tick()
    c.accept(x.message('$two', 'Next', extra))
    await c.tick()
    expect(x.hermes.cancel).not.toHaveBeenCalled()
  })
}
it('does not interrupt for a later separate request or exceed the text limit', async () => {
  for (const delay of [100, 11_000]) {
    const x = setup(),
      c = x.make()
    c.accept(x.message('$one', 'a'.repeat(delay === 100 ? 15_900 : 5)))
    x.advance(1500)
    await c.tick()
    x.advance(delay)
    c.accept(x.message('$two', 'b'.repeat(100)))
    await c.tick()
    expect(x.hermes.cancel).not.toHaveBeenCalled()
  }
})

it('freezes an uncertain submission before merging a later correction', async () => {
  const x = setup(),
    c = x.make()
  c.accept(x.message('$one', 'First'))
  x.advance(1500)
  x.hermes.submit.mockRejectedValueOnce(new Error('lost response'))
  await expect(c.tick()).rejects.toThrow('lost response')
  c.accept(x.message('$two', 'Correction'))
  await x.make().tick()
  expect(x.hermes.submit.mock.calls[0]).toEqual(x.hermes.submit.mock.calls[1])
  expect(x.hermes.cancel).toHaveBeenCalledWith('original')
})
it('preserves a third message arriving while the stop request is in flight', async () => {
  const x = setup(),
    c = x.make()
  c.accept(x.message('$one', 'First'))
  x.advance(1500)
  await c.tick()
  c.accept(x.message('$two', 'Correction'))
  x.hermes.cancel.mockImplementation(async () => {
    c.accept(x.message('$three', 'And this detail'))
    const run: HermesRun = { run_id: 'original', status: 'interrupted' }
    x.state(run)
    return run
  })
  await c.tick()
  await x.make().tick()
  x.advance(1500)
  x.state({ run_id: 'combined', status: 'completed', output: 'Done' })
  await x.make().tick()
  const body = (x.hermes.submit.mock.calls as unknown as unknown[][])[1]![1]
  expect(body).toContain('First')
  expect(body).toContain('Correction')
  expect(body).toContain('And this detail')
  expect(x.hermes.submit).toHaveBeenCalledTimes(2)
  expect(x.room.feedback).toHaveBeenCalledWith('done', '$three')
})
it('keeps the original result and queued follow-up when cancellation is unsupported', async () => {
  const x = setup(),
    c = x.make()
  c.accept(x.message('$one', 'First'))
  x.advance(1500)
  await c.tick()
  c.accept(x.message('$two', 'Next'))
  x.hermes.cancel.mockRejectedValue(new Error('unsupported'))
  await c.tick()
  await x.make().tick()
  expect(x.hermes.cancel).toHaveBeenCalledOnce()
  expect(x.hermes.submit).toHaveBeenCalledOnce()
  x.state({ run_id: 'original', status: 'completed', output: 'First result' })
  await c.tick()
  x.advance(1500)
  await c.tick()
  expect((x.hermes.submit.mock.calls as unknown as unknown[][])[1]![1]).toBe('Next')
})

it('preserves arrival order for messages with the same Matrix timestamp', async () => {
  const x = setup(),
    c = x.make()
  c.accept(x.message('$one', 'Create Nina'))
  c.accept(x.message('$two', 'I mean Nova'))
  x.advance(1500)
  x.state({ run_id: 'combined', status: 'completed', output: 'Done' })
  await c.tick()
  const body = (x.hermes.submit.mock.calls as unknown as [string, string][])[0]![1]
  expect(body.indexOf('Create Nina')).toBeLessThan(body.indexOf('I mean Nova'))
})
