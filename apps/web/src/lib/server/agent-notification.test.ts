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
    // event_id_only pushers (SDK agents today) carry no type: the server only knows "activity".
    expect(notificationReason('@ai.k:h', {})).toEqual({ reason: 'activity', encrypted: null })
    expect(notificationMetadata(undefined, null)).toEqual({})
  })
})
