import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ web: vi.fn(), agents: vi.fn() }))
vi.mock('./push', () => ({ handleNotify: mocks.web }))
vi.mock('./push-deps', () => ({ realPushDeps: () => ({}) }))
vi.mock('./agent-events', () => ({ handleAgentNotify: mocks.agents }))
vi.mock('./agent-events-deps', () => ({ realAgentEventDeps: () => ({}) }))
import { POST } from '@/app/api/push/notify/route'
function request(notification: unknown) {
  return new NextRequest('https://heard.test/api/push/notify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ notification }),
  })
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.web.mockResolvedValue({ rejected: [] })
  mocks.agents.mockResolvedValue({ rejected: [] })
})
describe('push ingress', () => {
  it('discards content and ciphertext before browser or agent delivery', async () => {
    const response = await POST(
      request({
        room_id: '!r',
        event_id: '$e',
        sender_display_name: 'Kirra',
        content: { body: 'public content', ciphertext: 'encrypted private bytes' },
        devices: [
          {
            app_id: 'au.heard.web',
            pushkey: 'key',
            tweaks: { 'au.heard.context': { kind: 'dm', href: '/dm/!r', title: 'Kirra' } },
          },
        ],
      }),
    )
    expect(response.status).toBe(200)
    expect(mocks.web.mock.calls[0]?.[1].notification.content).toBeUndefined()
    expect(mocks.agents.mock.calls[0]?.[1].notification.content).toBeUndefined()
    expect(mocks.web.mock.calls[0]?.[1].notification.sender_display_name).toBe('Kirra')
  })
  it('keeps agent wake-up delivery independent from browser filtering', async () => {
    mocks.agents.mockResolvedValue({ rejected: ['expired-agent'] })
    const response = await POST(
      request({ devices: [{ app_id: 'au.heard.agent', pushkey: 'expired-agent' }] }),
    )
    expect(await response.json()).toEqual({ rejected: ['expired-agent'] })
  })
  it('asks the homeserver to retry a delivery failure', async () => {
    mocks.web.mockRejectedValue(new Error('temporary'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect((await POST(request({ devices: [] }))).status).toBe(503)
      expect(mocks.agents).toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })
  it('turns event content into relation and mention metadata only', async () => {
    await POST(
      request({
        room_id: '!r',
        event_id: '$e',
        type: 'm.room.encrypted',
        content: {
          ciphertext: 'encrypted private bytes',
          'au.heard.silent': true,
          'm.relates_to': { rel_type: 'm.thread', event_id: '$root' },
          'm.mentions': { user_ids: ['@ai.k:h'] },
        },
        devices: [{ app_id: 'au.heard.agent', pushkey: 'agent' }],
      }),
    )
    const notification = mocks.agents.mock.calls[0]?.[1].notification
    expect(notification.content).toBeUndefined()
    expect(mocks.web.mock.calls[0]?.[1].notification.silent).toBe(true)
    expect(notification.relation).toEqual({ relType: 'm.thread', inReplyTo: false })
    expect(notification.mentions).toBeUndefined()
    expect(JSON.stringify(notification)).not.toContain('encrypted private bytes')
  })
  it('passes only type, target and membership for a standard-format invite', async () => {
    await POST(
      request({
        room_id: '!r',
        event_id: '$invite',
        type: 'm.room.member',
        sender: '@bob:h',
        room_name: 'Secret plans',
        user_is_target: true,
        content: { membership: 'invite', displayname: 'Kirra', reason: 'private note' },
        devices: [{ app_id: 'au.heard.agent', pushkey: 'agent' }],
      }),
    )
    const notification = mocks.agents.mock.calls[0]?.[1].notification
    expect(notification).toMatchObject({
      type: 'm.room.member',
      user_is_target: true,
      membership: 'invite',
    })
    expect(notification.content).toBeUndefined()
    expect(JSON.stringify(notification)).not.toContain('private note')
    expect(JSON.stringify(notification)).not.toContain('Secret plans')
  })
  it('rejects malformed devices before invoking delivery', async () => {
    expect((await POST(request({ devices: [{ pushkey: 12 }] }))).status).toBe(400)
    expect(mocks.web).not.toHaveBeenCalled()
  })
})
