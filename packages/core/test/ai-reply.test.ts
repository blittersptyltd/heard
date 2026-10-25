import { it, expect } from 'vitest'
import { MatrixEvent } from 'matrix-js-sdk'
import { toHeardMessage } from '../src/timeline.js'

it('renders only valid encrypted AI reply preview units', () => {
  function message(sender: string, encrypted: boolean, units: unknown) {
    const event = new MatrixEvent({
      type: 'm.room.message',
      sender,
      event_id: '$reply',
      room_id: '!dm:local',
      content: {
        msgtype: 'm.text',
        body: 'Hello',
        'au.heard.ai_reply': { version: 1, sourceEventId: '$incoming', units, mode: 'preview' },
      },
    })
    event.isEncrypted = () => encrypted
    return toHeardMessage(event)
  }
  expect(message('@ai.alex:local', true, 2)?.aiReply).toMatchObject({ units: 2, mode: 'preview' })
  expect(message('@human:local', true, 2)?.aiReply).toBeUndefined()
  expect(message('@ai.alex:local', false, 2)?.aiReply).toBeUndefined()
  expect(message('@ai.alex:local', true, -1)?.aiReply).toBeUndefined()
})
