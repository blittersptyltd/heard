import { beforeEach, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { POST } from '@/app/api/agents/grokbot-wake/route'
import { dispatchWakes, requestHostWake, scheduleWake, wakeConfig } from './grokbot-wake'
import type { AgentEvent } from './agent-events'

const { mock, send, rpc, identity, encrypt } = vi.hoisted(() => ({
  mock: {
    from: vi.fn(),
    not: vi.fn(),
    or: vi.fn(),
    eq: vi.fn(),
    select: vi.fn(),
    lt: vi.fn(),
    update: vi.fn(),
    maybeSingle: vi.fn(),
  },
  send: vi.fn(),
  rpc: vi.fn(),
  identity: vi.fn(),
  encrypt: vi.fn(),
}))
vi.mock('./matrix-auth', () => ({ whoIsDevice: identity }))
vi.mock('./supabase-admin', () => ({ createAdminClient: () => ({ ...mock, rpc }) }))
vi.mock('./agent-events-deps', () => ({ postAgentWebhook: send }))
vi.mock('./secrets', () => ({
  decryptSecret: () => JSON.stringify(config),
  encryptSecret: encrypt,
}))
vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }))
const config = {
  webhookUrl: 'https://api2.cursor.sh/automations/webhook/fixture-123',
  senderKey: 'fake-fixture-secret-key',
}
const event: AgentEvent = {
  roomId: '!test',
  userId: '@test',
  eventId: '$event',
  notificationId: 'notification',
  id: 1,
  unread: 1,
  createdAt: new Date().toISOString(),
  encrypted: true,
  reason: 'activity',
}
const post = (body: unknown) => POST({ json: async () => body } as NextRequest)
beforeEach(() => {
  vi.resetAllMocks()
  for (const fn of Object.values(mock)) fn.mockReturnValue(mock)
  mock.maybeSingle.mockResolvedValue({ data: { user_id: '@test' } })
  identity.mockResolvedValue({ userId: '@test', deviceId: 'device' })
  encrypt.mockReturnValue('sealed')
  rpc.mockResolvedValue({
    data: [{ recipient: '@test', ticket: 'abc', config: 'sealed', attempt: 1 }],
  })
  send.mockResolvedValue('ok')
})
it('requires an enrolled device and cannot register or change rooms', async () => {
  identity.mockResolvedValueOnce(null)
  expect((await post({ action: 'configure', config })).status).toBe(401)
  mock.maybeSingle.mockResolvedValueOnce({ data: null })
  expect((await post({ action: 'configure', config })).status).toBe(403)
  expect(mock.eq).toHaveBeenCalledWith('device_id', 'device')
  expect(mock.eq).toHaveBeenCalledWith('user_id', '@test')
  expect(mock.eq).toHaveBeenCalledWith('enabled', true)
  expect((await post({ action: 'configure', config, roomId: '!other' })).status).toBe(400)
  expect(mock.update).not.toHaveBeenCalled()
})
it('seals both URL and bearer credential and returns neither', async () => {
  const response = await post({ action: 'configure', config })
  expect(await response.json()).toEqual({ state: 'configured' })
  expect(encrypt).toHaveBeenCalledWith(JSON.stringify(config))
  expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ config_ciphertext: 'sealed' }))
  expect(JSON.stringify(mock.update.mock.calls)).not.toContain('fixture')
  expect(send).not.toHaveBeenCalled()
  expect((await post({ action: 'disable' })).status).toBe(200)
  expect(mock.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ config_ciphertext: null, activated_at: null }),
  )
})
it.each(['https://api.grok.com/fixture', 'https://api.x.ai/fixture'])(
  'keeps existing Grok destinations valid at %s',
  (webhookUrl) => {
    expect(wakeConfig.safeParse({ ...config, webhookUrl }).success).toBe(true)
  },
)
it.each([
  'https://api2.cursor.sh/automations/webhook/',
  'https://api2.cursor.sh/automations/webhook/fixture/other',
  'https://api2.cursor.sh/automations/webhook/fixture%2fother',
  'https://api2.cursor.sh/automations/webhook/fixture?token=test',
  'https://api2.cursor.sh/automations/webhook/fixture#test',
  'https://api2.cursor.sh/other',
  'https://api2.cursor.sh.evil.test/automations/webhook/fixture',
  'https://other.cursor.sh/automations/webhook/fixture',
  'http://api2.cursor.sh/automations/webhook/fixture',
  'http://grok.com/test',
  'https://grok.com.evil.test/r',
  'https://fakegrok.com/r',
  'https://user@grok.com/path',
  'https://localhost/',
  'https://x.ai/path?key=a',
  'https://grok.com:8000/path',
  'https://127.0.0.1/p',
  'bad',
])('rejects unsupported target %s', (webhookUrl) => {
  expect(wakeConfig.safeParse({ ...config, webhookUrl }).success).toBe(false)
})
it('defers a content-free wake until after the response and records only acceptance', async () => {
  const schedule = vi.fn()
  scheduleWake(event, schedule)
  expect(send).not.toHaveBeenCalled()
  await schedule.mock.calls[0]![0]()
  expect(mock.eq).toHaveBeenCalledWith('room_id', '!test')
  expect(mock.lt).toHaveBeenCalledWith('activated_at', event.createdAt)
  expect(rpc).toHaveBeenCalledWith('claim_grokbot_wakes', { p_user: '@test' })
  expect(send).toHaveBeenCalledWith(
    config.webhookUrl,
    JSON.stringify({ type: 'heard.resume', wakeId: 'abc' }),
    { Authorization: 'Bearer ' + config.senderKey },
  )
  expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ state: 'accepted' }))
  expect(mock.eq).toHaveBeenCalledWith('wake_id', 'abc')
  expect(mock.eq).toHaveBeenCalledWith('state', 'sending')
})
it('skips missing enrollment, public events, reactions and exhausted retries', async () => {
  const schedule = vi.fn()
  scheduleWake({ ...event, encrypted: false }, schedule)
  scheduleWake({ ...event, reason: 'reaction' }, schedule)
  expect(schedule).not.toHaveBeenCalled()
  mock.maybeSingle.mockResolvedValueOnce({ data: null })
  scheduleWake(event, schedule)
  await schedule.mock.calls[0]![0]()
  expect(rpc).not.toHaveBeenCalled()
  rpc.mockResolvedValueOnce({ data: [] })
  await dispatchWakes(null)
  expect(send).not.toHaveBeenCalled()
})
it('rejects stale callbacks and passes the authenticated device and checkpoint to the DB', async () => {
  rpc.mockResolvedValueOnce({ data: false })
  const lastSyncedAt = Date.now()
  expect((await post({ action: 'sync', lastSyncedAt })).status).toBe(409)
  expect(rpc).toHaveBeenCalledWith('confirm_grokbot_sync', {
    p_user: '@test',
    p_device: 'device',
    p_ticket: null,
    p_sync: new Date(lastSyncedAt).toISOString(),
  })
})

it('claims a pinned host ticket without advancing any message cursor', async () => {
  mock.maybeSingle.mockResolvedValueOnce({ data: { config_ciphertext: 'sealed' } })
  expect(await requestHostWake('@test', 'device')).toBe('accepted')
  const claim = mock.update.mock.calls[0]![0]
  expect(claim).toMatchObject({ state: 'sending', attempts: 1 })
  expect(claim).not.toHaveProperty('through_event')
  expect(mock.eq).toHaveBeenCalledWith('device_id', 'device')
  expect(mock.eq).toHaveBeenCalledWith('enabled', true)
  expect(mock.or).toHaveBeenCalledWith(expect.stringMatching(/^sent_at.is.null,sent_at.lt./))
  expect(send).toHaveBeenCalledTimes(1)
  expect(JSON.parse(send.mock.calls[0]![1])).toEqual({
    type: 'heard.resume',
    wakeId: claim.wake_id,
  })
  expect(mock.eq).toHaveBeenCalledWith('wake_id', claim.wake_id)
  expect(mock.eq).toHaveBeenCalledWith('state', 'sending')
})
it('leaves a recent message wake or disabled registration alone', async () => {
  mock.maybeSingle.mockResolvedValueOnce({ data: null })
  expect(await requestHostWake('@test', 'device')).toBe('skipped')
  expect(send).not.toHaveBeenCalled()
})
