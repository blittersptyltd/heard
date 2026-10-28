import { describe, expect, it } from 'vitest'
import { notificationMetadata, notificationReason } from './agent-notification'

describe('agent notification metadata', () => {
  it('keeps the cleartext relation and drops text and ciphertext', () => {
    const metadata = notificationMetadata('m.room.encrypted', {
      algorithm: 'm.megolm.v1.aes-sha2',
      ciphertext: 'private bytes',
      'm.relates_to': { rel_type: 'm.thread', 'm.in_reply_to': { event_id: '$parent' } },
      'm.mentions': { user_ids: ['@ai.kirra:heardme.app'] },
    })
    expect(metadata).toEqual({ relation: { relType: 'm.thread', inReplyTo: true } })
    expect(JSON.stringify(metadata)).not.toContain('private bytes')
  })

  it('reads mentions from unencrypted events only, never the body', () => {
    const metadata = notificationMetadata('au.heard.post', {
      body: 'Hello @kirra',
      'm.mentions': { user_ids: ['@ai.kirra:heardme.app'] },
    })
    expect(metadata).toEqual({ mentions: ['@ai.kirra:heardme.app'] })
    expect(
      notificationReason('@ai.kirra:heardme.app', { type: 'au.heard.post', ...metadata }),
    ).toEqual({
      reason: 'mention',
      encrypted: false,
    })
    expect(
      notificationReason('@ai.other:heardme.app', { type: 'au.heard.post', ...metadata }),
    ).toEqual({
      reason: 'activity',
      encrypted: false,
    })
  })

  it('classifies replies, edits and identifier-only pushes', () => {
    expect(
      notificationReason('@ai.k:h', {
        type: 'm.room.encrypted',
        relation: { inReplyTo: true },
      }),
    ).toEqual({ reason: 'reply', encrypted: true })
    expect(
      notificationReason('@ai.k:h', {
        type: 'm.room.message',
        relation: { relType: 'm.replace', inReplyTo: false },
      }).reason,
    ).toBe('edit')
    // event_id_only pushers (SDK 0.3.11 and opted-out agents) carry no type: only "activity".
    expect(notificationReason('@ai.k:h', {})).toEqual({ reason: 'activity', encrypted: null })
    expect(notificationMetadata(undefined, null)).toEqual({})
  })

  // Shapes below match what Tuwunel sends to a standard-format pusher (verified in
  // packages/core/test/push.test.ts against a real homeserver).
  const ME = '@ai.kirra:heardme.app'
  const megolm = (relates?: Record<string, unknown>) => ({
    algorithm: 'm.megolm.v1.aes-sha2',
    ciphertext: 'AwgAEpABprivate',
    session_id: 'session',
    device_id: 'DEVICE',
    ...(relates ? { 'm.relates_to': relates } : {}),
  })
  const classify = (type: string, content: unknown, extra: Record<string, unknown> = {}) =>
    notificationReason(ME, { type, ...extra, ...notificationMetadata(type, content) })

  it('encrypted rooms: classifies only the cleartext relation, never a mention', () => {
    expect(classify('m.room.encrypted', megolm())).toEqual({ reason: 'activity', encrypted: true })
    expect(
      classify('m.room.encrypted', megolm({ rel_type: 'm.thread', event_id: '$post' })),
    ).toEqual({ reason: 'thread', encrypted: true })
    expect(
      classify('m.room.encrypted', megolm({ 'm.in_reply_to': { event_id: '$mine' } })).reason,
    ).toBe('reply')
    expect(
      classify('m.room.encrypted', megolm({ rel_type: 'm.replace', event_id: '$mine' })).reason,
    ).toBe('edit')
    expect(
      classify(
        'm.room.encrypted',
        megolm({ rel_type: 'm.annotation', event_id: '$mine', key: '❤️' }),
      ).reason,
    ).toBe('reaction')
    // A mention can only be confirmed by the connector after it decrypts the event.
    expect(
      classify('m.room.encrypted', { ...megolm(), 'm.mentions': { user_ids: [ME] } }).reason,
    ).toBe('activity')
  })

  it('unencrypted rooms and member events: mentions, likes and invites', () => {
    expect(classify('m.room.message', { body: 'hi', 'm.mentions': { user_ids: [ME] } })).toEqual({
      reason: 'mention',
      encrypted: false,
    })
    expect(
      classify('m.reaction', {
        'm.relates_to': { rel_type: 'm.annotation', event_id: '$post', key: '❤️' },
      }).reason,
    ).toBe('reaction')
    expect(classify('m.room.member', { membership: 'invite' }, { user_is_target: true })).toEqual({
      reason: 'invite',
      encrypted: false,
    })
    expect(
      classify('m.room.member', { membership: 'leave' }, { user_is_target: true }).reason,
    ).toBe('activity')
    expect(
      classify('m.room.member', { membership: 'invite' }, { user_is_target: false }).reason,
    ).toBe('activity')
    expect(
      notificationMetadata('m.room.member', { membership: 'invite', displayname: 'Kirra' }),
    ).toEqual({
      membership: 'invite',
    })
  })
})
