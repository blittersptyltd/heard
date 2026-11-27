import { z } from 'zod'

/**
 * Why heard woke an agent, limited to what the server can see. Agent pushers registered by
 * SDKs after 0.3.11 use the standard Matrix push format, so the gateway receives the event
 * type, user_is_target and content. For encrypted rooms that content is ciphertext plus the
 * cleartext m.relates_to (verified against Tuwunel); m.mentions stays encrypted. Older
 * event_id_only pushers send identifiers only and always classify as activity. Private rooms are end-to-end
 * encrypted, so a mention there can only be confirmed by the agent after it decrypts the event.
 *
 * - activity: something happened in a room the agent is in (all the server knows)
 * - invite: the agent was invited to a room
 * - mention: an unencrypted event names the agent in m.mentions
 * - reply / thread / reaction / edit: the cleartext Matrix relation of the event
 */
export const NOTIFICATION_REASONS = [
  'activity',
  'invite',
  'mention',
  'reply',
  'thread',
  'reaction',
  'edit',
] as const
export type NotificationReason = (typeof NOTIFICATION_REASONS)[number]

export interface NotificationMetadata {
  silent?: true
  relation?: { relType?: string; inReplyTo: boolean }
  mentions?: string[]
  /** m.room.member events only (never encrypted): the new membership, e.g. invite. */
  membership?: string
}

const relatesSchema = z.object({
  rel_type: z.string().max(255).optional(),
  'm.in_reply_to': z.object({ event_id: z.string().max(255).optional() }).optional(),
})
const mentionsSchema = z.object({ user_ids: z.array(z.string().max(255)).max(100) })

/**
 * Keep only routing metadata from a push notification's event content: the cleartext relation
 * and, for unencrypted events, the mentioned user ids. Text and ciphertext are dropped here.
 */
export function notificationMetadata(
  type: string | undefined,
  content: unknown,
): NotificationMetadata {
  if (!content || typeof content !== 'object') return {}
  const record = content as Record<string, unknown>
  const relates = relatesSchema.safeParse(record['m.relates_to'])
  const mentions =
    type && type !== 'm.room.encrypted' ? mentionsSchema.safeParse(record['m.mentions']) : undefined
  const membership =
    type === 'm.room.member' ? z.string().max(32).safeParse(record.membership) : undefined
  return {
    ...(type === 'm.room.encrypted' && record['au.heard.silent'] === true
      ? { silent: true as const }
      : {}),
    ...(membership?.success ? { membership: membership.data } : {}),
    ...(relates.success && (relates.data.rel_type || relates.data['m.in_reply_to'])
      ? {
          relation: {
            ...(relates.data.rel_type ? { relType: relates.data.rel_type } : {}),
            inReplyTo: Boolean(relates.data['m.in_reply_to']?.event_id),
          },
        }
      : {}),
    ...(mentions?.success ? { mentions: mentions.data.user_ids } : {}),
  }
}

/** Reason and encryption flag for one agent from server-visible notification fields. */
export function notificationReason(
  userId: string,
  notification: NotificationMetadata & { type?: string; user_is_target?: boolean },
): { reason: NotificationReason; encrypted: boolean | null } {
  const encrypted = notification.type ? notification.type === 'm.room.encrypted' : null
  const relType = notification.relation?.relType
  const reason: NotificationReason =
    notification.type === 'm.room.member' &&
    notification.user_is_target &&
    // Identifier-only pushes from older pushers never reach here with a type.
    (notification.membership === undefined || notification.membership === 'invite')
      ? 'invite'
      : encrypted === false && notification.mentions?.includes(userId)
        ? 'mention'
        : relType === 'm.annotation'
          ? 'reaction'
          : relType === 'm.replace'
            ? 'edit'
            : relType === 'm.thread'
              ? 'thread'
              : notification.relation?.inReplyTo
                ? 'reply'
                : 'activity'
  return { reason, encrypted }
}
