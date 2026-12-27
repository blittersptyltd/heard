import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/agents/monitor/route'
import { changes, assess, checkAgents, lastSeen, telegram } from './agent-monitor'

const { matrix, lease, save, update } = vi.hoisted(() => ({
  matrix: vi.fn(),
  lease: vi.fn(),
  save: vi.fn(),
  update: vi.fn(),
}))
vi.mock('./matrix-fetch', () => ({ matrixServerFetch: matrix }))
vi.mock('./env', () => ({
  serverEnv: () => ({ HOMESERVER_ADMIN_ACCESS_TOKEN: 'test', CRON_SECRET: 'cron' }),
}))
vi.mock('./supabase-admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      update(values: unknown) {
        update(values)
        return this
      },
      eq() {
        return this
      },
      lt() {
        return this
      },
      select() {
        return this
      },
      maybeSingle: lease,
      single: save,
    }),
  }),
}))

const wake = vi.hoisted(() => vi.fn())
vi.mock('./grokbot-wake', () => ({ requestHostWake: wake }))
const one = { host: 'Mac', name: 'One', user: '@ai.one:test', device: 'ABC' }
const two = { host: 'Mac', name: 'Two', user: '@ai.two:test', device: 'XYZ' }
const keys = ['@ai.one:test/ABC', '@ai.two:test/XYZ']
const now = Date.now()
const up = assess(undefined, now, now)
const down = assess(undefined, now - 300000, now)
const snapshot = (a = up, b = up) => ({ '@ai.one:test/ABC': a, '@ai.two:test/XYZ': b })
const send = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('HEARD_MONITOR_TELEGRAM', JSON.stringify({ token: '123:test', chat: '45' }))
  vi.stubGlobal('fetch', send)
  matrix.mockImplementation(async () =>
    Response.json({ device_id: 'ABC', last_seen_ts: now - 310000 }),
  )
  lease.mockResolvedValue({
    data: { targets: [one], observations: {}, notifications_enabled: true, notified: [] },
  })
  save.mockResolvedValue({ error: null })
  send.mockImplementation(async () => Response.json({ ok: true }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it('rejects calls without the cron secret', async () => {
  expect((await GET(new Request('https://example.test/'))).status).toBe(401)
  expect(lease).not.toHaveBeenCalled()
})
it('checks only the configured device', async () => {
  expect(await lastSeen(one, 'test')).toBe(now - 310000)
  expect(matrix.mock.calls[0]![0]).toBe('/_synapse/admin/v2/users/%40ai.one%3Atest/devices/ABC')
  matrix.mockResolvedValueOnce(Response.json({ device_id: 'wrong', last_seen_ts: now }))
  await expect(lastSeen(one, 'test')).rejects.toThrow()
})
it('distinguishes missing devices from a broken monitoring route', async () => {
  matrix.mockResolvedValueOnce(Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 }))
  expect(await lastSeen(one, 'test')).toBeNull()
  matrix.mockResolvedValueOnce(Response.json({ errcode: 'M_UNRECOGNIZED' }, { status: 404 }))
  await expect(lastSeen(one, 'test')).rejects.toThrow()
  const first = assess(up, null, now)
  expect(first.offline).toBe(false)
  expect(assess(first, null, now).offline).toBe(true)
})
it('gives intermittent sync time to recover', () => {
  expect(assess(up, now - 299999, now).offline).toBe(false)
  expect(down.offline).toBe(true)
  expect(assess(down, now, now)).toEqual(up)
})
it('alerts once for the host and reports partial recovery', () => {
  const first = changes([one, two], snapshot(down, down), [])
  expect(first.message).toContain('Mac may be offline')
  expect(first.next).toEqual(keys)
  expect(changes([one, two], snapshot(down, down), first.next).message).toBe('')
  expect(changes([one, two], snapshot(down, up), first.next).message).toContain(
    'Mac recovered — Two',
  )
  expect(changes([one, two], snapshot(down, up), []).message).not.toContain('may be offline')
})
it('reports lost visibility without declaring downtime or false recovery', () => {
  const first = assess(up, undefined, now)
  const blind = assess(first, undefined, now)
  expect(changes([one], snapshot(first), []).message).toBe('')
  const warning = changes([one], snapshot(blind), [])
  expect(warning.message).toContain('cannot check')
  expect(changes([one], snapshot(), warning.next).message).toContain('again')
  expect(assess(down, undefined, now).offline).toBe(true)
})
it('does no work if another cron owns the lease', async () => {
  lease.mockResolvedValueOnce({ data: null })
  expect(await checkAgents()).toEqual({ skipped: true })
  expect(matrix).not.toHaveBeenCalled()
})
it('collects observations silently during commissioning', async () => {
  lease.mockResolvedValueOnce({
    data: { targets: [one], observations: {}, notifications_enabled: false, notified: [] },
  })
  await checkAgents()
  expect(send).not.toHaveBeenCalled()
  expect(update.mock.lastCall![0].observations[keys[0]!].offline).toBe(true)
})
it('advances alert state only after accepted delivery', async () => {
  send.mockResolvedValueOnce(Response.json({ ok: false }))
  await expect(checkAgents()).rejects.toThrow()
  expect(update.mock.lastCall![0]).toMatchObject({ delivery_failed: true, notified: [] })
  await checkAgents()
  expect(update.mock.lastCall![0]).toMatchObject({ delivery_failed: false, notified: [keys[0]] })
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.lastCall![1].body).not.toContain('ABC')
})
it('refuses a group Telegram recipient', async () => {
  vi.stubEnv('HEARD_MONITOR_TELEGRAM', JSON.stringify({ token: '123:test', chat: '-45' }))
  await expect(telegram('test')).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
})

function hostCheck(ages: (number | null)[], previous?: Record<string, unknown>, enabled = true) {
  const targets = [{ ...one, wakeOnOutage: true }, two, { ...two, host: 'Other', device: 'OTH' }]
  lease.mockResolvedValueOnce({
    data: {
      targets,
      observations: previous?.observations ?? {},
      notifications_enabled: enabled,
      notified: previous?.notified ?? [],
    },
  })
  ages.forEach((age, i) => {
    if (age === null) matrix.mockRejectedValueOnce(new Error('timeout'))
    else
      matrix.mockResolvedValueOnce(
        Response.json({ device_id: targets[i]!.device, last_seen_ts: Date.now() - age * 1000 }),
      )
  })
  return checkAgents().then(() => update.mock.lastCall![0])
}
it('wakes a shared VM once and silently clears a successful recovery', async () => {
  wake.mockResolvedValueOnce('accepted')
  const first = await hostCheck([330, 330, 1])
  expect(wake).toHaveBeenCalledWith(one.user, one.device)
  expect(first.notified).toEqual([])
  expect(first.observations[keys[0]!].wake.result).toBe('accepted')
  const recovered = await hostCheck([1, 1, 1], first)
  expect(recovered.observations[keys[0]!].wake).toBeUndefined()
  expect(send).not.toHaveBeenCalled()
  await hostCheck([340, 340, 1], recovered)
  expect(wake).toHaveBeenCalledTimes(2)
})
it.each(['accepted', 'failed', 'skipped', 'error'])(
  'alerts once after persistent outage (%s)',
  async (result) => {
    if (result === 'error') wake.mockRejectedValueOnce(new Error('unavailable'))
    else wake.mockResolvedValueOnce(result)
    const first = await hostCheck([330, 330, 1])
    const second = await hostCheck([340, 340, 1], first)
    expect(send).not.toHaveBeenCalled()
    second.observations[keys[0]!].wake.at -= 120000
    const reported = await hostCheck([450, 450, 1], second)
    await hostCheck([570, 570, 1], reported)
    expect(wake).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![1].body).toContain('Mac may be offline')
  },
)
it('isolates unrelated incidents and reports only the agent still down', async () => {
  wake.mockResolvedValueOnce('accepted')
  const first = await hostCheck([360, 360, 360])
  expect(send.mock.calls[0]![1].body).toContain('Other')
  expect(send.mock.calls[0]![1].body).not.toContain('Mac')
  first.observations[keys[0]!].wake.at -= 120000
  await hostCheck([1, 480, 480], first)
  expect(send.mock.calls[1]![1].body).toContain('Two')
  expect(send.mock.calls[1]![1].body).not.toContain('One')
})
it('does not wake an active host, use failed checks as evidence or wake during observation mode', async () => {
  await hostCheck([360, 1, 1])
  await hostCheck([360, null, 1])
  await hostCheck([360, 360, 1], undefined, false)
  expect(wake).not.toHaveBeenCalled()
})
it('avoids a premature single-agent alert when device polls straddle the timeout', async () => {
  const early = await hostCheck([304, 295, 1])
  expect(wake).not.toHaveBeenCalled()
  wake.mockResolvedValueOnce('accepted')
  await hostCheck([424, 415, 1], early)
  expect(wake).toHaveBeenCalledTimes(1)
  expect(send).not.toHaveBeenCalled()
})
