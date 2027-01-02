import { expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
import { installFeedbackRouting } from './feedback-routing'
vi.mock('@heard/core', () => ({
  HEARD_DM_LIKE_EVENT_TYPE: 'au.heard.dm.like',
  HEARD_DM_RECEIVED_EVENT_TYPE: 'au.heard.dm.received',
  isGroupChat: (room: { group: boolean }) => room.group,
  roomMessages: () => [{ eventId: '$original', sender: '@author:test' }],
}))
it('routes only added reactions to the author, without exposing the encrypted target', () => {
  const sent = vi.fn()
  const matrix = { sendEvent: sent, getRoom: (id: string) => ({ group: id === '!chat' }) }
  const install = () => installFeedbackRouting(matrix as unknown as HeardClient['matrix'])
  install()
  const initial = matrix.sendEvent
  install()
  expect(matrix.sendEvent).toBe(initial)
  const payload = { eventId: '$original', liked: true }
  matrix.sendEvent('!chat', 'au.heard.dm.like', payload)
  matrix.sendEvent('!dm', 'au.heard.dm.like', payload)
  matrix.sendEvent('!dm', 'au.heard.dm.like', { ...payload, liked: false })
  matrix.sendEvent('!dm', 'au.heard.dm.received', { eventId: '$original' })
  matrix.sendEvent('!chat', 'm.room.message', payload)
  const feedback = { rel_type: 'au.heard.feedback' }
  expect(sent.mock.calls.map((call) => call[2]['m.relates_to'])).toEqual([
    { ...feedback, notify: '@author:test' },
    { ...feedback, notify: 'dm' },
    feedback,
    feedback,
    undefined,
  ])
  expect(payload).not.toHaveProperty('m.relates_to')
})
