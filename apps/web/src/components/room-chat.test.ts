import { describe, expect, it } from 'vitest'
import type { HeardMessage } from '@heard/core'
import { dmMessageStatus, latestOutgoingMessageId } from '@/components/room-chat'

const message = (eventId: string, sender: string): HeardMessage => ({
  roomId: '!dm:heardme.app',
  eventId,
  sender,
  body: eventId,
  wasEncrypted: true,
  ts: 1,
})

describe('DM message status', () => {
  it('only selects the latest outgoing message', () => {
    expect(
      latestOutgoingMessageId(
        [
          message('$mine-1', '@me:heardme.app'),
          message('$theirs', '@them:heardme.app'),
          message('$mine-2', '@me:heardme.app'),
        ],
        '@me:heardme.app',
      ),
    ).toBe('$mine-2')
  })

  it('shows read when core reports the read receipt', () => {
    const heard = { dmDeliveryStatus: () => 'read' as const }
    expect(dmMessageStatus(heard, '!dm:heardme.app', '$message')).toBe('read')
  })

  it('shows received only when core confirms delivery', () => {
    const received = { dmDeliveryStatus: () => 'received' as const }
    const sent = { dmDeliveryStatus: () => 'sent' as const }
    expect(dmMessageStatus(received, '!dm:heardme.app', '$message')).toBe('received')
    expect(dmMessageStatus(sent, '!dm:heardme.app', '$message')).toBeNull()
  })
})
