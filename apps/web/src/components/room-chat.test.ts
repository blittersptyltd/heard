import { describe, expect, it } from 'vitest'
import type { HeardMessage } from '@heard/core'
import {
  dmMessageStatus,
  exactMessageTime,
  latestOutgoingMessageId,
  messageStatusLabel,
  messageTime,
  typingLabel,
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

describe('messageStatusLabel', () => {
  const dm = (status: 'sent' | 'received' | 'read') => ({ kind: 'dm' as const, status })
  const group = (readers: string[], others: number) => ({ kind: 'group' as const, readers, others })

  it('shows the local send state before anything the server says', () => {
    expect(messageStatusLabel({ sendState: 'sending' }, dm('read')).text).toBe('Sending…')
    expect(messageStatusLabel({ sendState: 'failed' }, group(['Ann'], 2)).text).toBe('Not sent')
  })

  it('keeps the DM states', () => {
    expect(messageStatusLabel({}, dm('sent')).text).toBe('Sent')
    expect(messageStatusLabel({}, dm('received')).text).toBe('Received')
    expect(messageStatusLabel({}, dm('read')).text).toBe('Read')
  })

  it('clears a stale sending or failed echo once Hermes confirms reading the message', () => {
    for (const sendState of ['sending', 'failed', undefined] as const)
      for (const status of ['Queued', 'Sent', 'Read'] as const)
        expect(messageStatusLabel({ sendState }, { kind: 'management', status }).text).toBe(status)
    expect(
      messageStatusLabel({ sendState: 'sending' }, { kind: 'management', status: null }).text,
    ).toBe('Sending…')
    expect(
      messageStatusLabel({ sendState: 'failed' }, { kind: 'management', status: null }).text,
    ).toBe('Not sent')
    for (const status of [null, 'Sending…'] as const)
      expect(messageStatusLabel({}, { kind: 'management', status }).text).toBe('Sent to Heard')
    expect(messageStatusLabel({}, { kind: 'management', status: 'Sent' }).text).toBe('Sent')
  })

  it('names who has read a group message, and says everyone only when all have', () => {
    expect(messageStatusLabel({}, group([], 3))).toEqual({ text: 'Sent' })
    expect(messageStatusLabel({}, group(['Tilly'], 3)).text).toBe('Read by Tilly')
    expect(messageStatusLabel({}, group(['Tilly', 'Salem'], 3)).text).toBe(
      'Read by Tilly and Salem',
    )
    expect(messageStatusLabel({}, group(['Tilly', 'Salem', 'Kirra'], 4))).toEqual({
      text: 'Read by 3',
      title: 'Read by Tilly, Salem, Kirra',
    })
    expect(messageStatusLabel({}, group(['Tilly', 'Salem', 'Kirra'], 3)).text).toBe(
      'Read by everyone',
    )
    expect(messageStatusLabel({}, group(['Tilly'], 1)).text).toBe('Read by Tilly')
  })
})

describe('typingLabel', () => {
  it('names one or two people and summarises more', () => {
    expect(typingLabel([])).toBeNull()
    expect(typingLabel(['Ann'])).toBe('Ann is replying…')
    expect(typingLabel(['Ann', 'Ben'])).toBe('Ann and Ben are replying…')
    expect(typingLabel(['Ann', 'Ben', 'Cal'])).toBe('Several people are replying…')
  })
})
