import { describe, expect, it } from 'vitest'
import type { HeardMessage } from '@heard/core'
import {
  dmMessageStatus,
  exactMessageTime,
  latestOutgoingMessageId,
  messageTime,
} from '@/components/room-chat'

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

  it('shows sent until core confirms delivery', () => {
    const received = { dmDeliveryStatus: () => 'received' as const }
    const sent = { dmDeliveryStatus: () => 'sent' as const }
    expect(dmMessageStatus(received, '!dm:heardme.app', '$message')).toBe('received')
    expect(dmMessageStatus(sent, '!dm:heardme.app', '$message')).toBe('sent')
  })
})

describe('DM message timestamps', () => {
  const ts = new Date(2026, 9, 26, 22, 2, 3).getTime()

  it('shows a concise local time beside every message', () => {
    expect(messageTime(ts)).toBe(
      new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ts),
    )
  })

  it('keeps the exact local date and time available', () => {
    expect(exactMessageTime(ts)).toBe(
      new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'medium',
      }).format(ts),
    )
  })
})
