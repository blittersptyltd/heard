import 'server-only'
import {
  DEFAULT_PUSH_PREFERENCES,
  pushContextSchema,
  type PushPreferences,
  type PushContext,
} from '../push-preferences'

/** Allowed notification metadata; the route discards event content, including ciphertext. */
export interface MatrixNotification {
  notification: {
    sender_display_name?: string
    room_id?: string
    event_id?: string
    counts?: { unread?: number; missed_calls?: number }
    /** Matrix event type: m.room.encrypted for private rooms. Not content. */
    type?: string
    silent?: true
    user_is_target?: boolean
    /**
     * Routing metadata derived at ingress, then the content is discarded: the cleartext
     * relation (Matrix keeps m.relates_to outside the ciphertext) and, for unencrypted
     * events only, the m.mentions user ids. Never message text.
     */
    relation?: { relType?: string; inReplyTo: boolean }
    mentions?: string[]
    membership?: string
    devices: {
      app_id: string
      pushkey: string
      pushkey_ts?: number
      data?: Record<string, unknown>
      tweaks?: Record<string, unknown>
    }[]
    prio?: string
  }
}

/** Event metadata only. Never message, post or comment text. */
export interface MessagePushPayload {
  roomId: string
  eventId: string
  kind: PushContext['kind']
  commentReply?: boolean
  reactionTarget?: 'message' | 'post' | 'comment'
  title: string
  href: string
  unread: number
}

export type PushPayload =
  | MessagePushPayload
  | {
      kind: 'device_approval'
      eventId: string
      title: string
      href: string
      expiresAt: number
    }

export interface PushSubscriptionRow {
  pushkey: string
  user_id: string
  endpoint: string
  p256dh: string
  auth: string
  device_id?: string | null
}

export interface PushDeps {
  find(pushkeys: string[]): Promise<PushSubscriptionRow[]>
  preferences(userId: string): Promise<PushPreferences>
  claim(pushkey: string, eventId: string): Promise<'claimed' | 'delivered' | 'busy'>
  complete(pushkey: string, eventId: string): Promise<void>
  release(pushkey: string, eventId: string): Promise<void>
  /** Sends a payload; resolves to 'ok', or 'gone' when the browser subscription no longer exists. */
  send(sub: PushSubscriptionRow, payload: PushPayload): Promise<'ok' | 'gone' | 'error'>
  touch(pushkey: string): Promise<void>
  remove(pushkey: string): Promise<void>
}

/**
 * Matrix push gateway: for each device in the notification, look the pushkey up and
 * send a Web Push. Rejected pushkeys are ones the homeserver should forget.
 */
export async function handleNotify(
  deps: PushDeps,
  body: MatrixNotification,
): Promise<{ rejected: string[] }> {
  const devices = body.notification.devices.filter((d) => d.app_id === 'au.heard.web')
  if (devices.length === 0 || body.notification.silent) return { rejected: [] }
  const subs = await deps.find(devices.map((d) => d.pushkey))
  const roomId = body.notification.room_id
  const eventId = body.notification.event_id
  const preferences = new Map<string, PushPreferences>()
  const rejected: string[] = []
  for (const device of devices) {
    const sub = subs.find((s) => s.pushkey === device.pushkey)
    if (!sub) {
      rejected.push(device.pushkey)
      continue
    }
    // Count-only updates, membership/state changes and unclassified events must
    // never turn into a generic "new message" alert.
    if (!roomId || !eventId) continue
    const context = pushContextSchema.safeParse(device.tweaks?.['au.heard.context'])
    if (!context.success) continue
    if (!preferences.has(sub.user_id))
      preferences.set(sub.user_id, await deps.preferences(sub.user_id))
    const prefs = preferences.get(sub.user_id) ?? DEFAULT_PUSH_PREFERENCES
    const { kind, title, href } = context.data
    if (!(kind === 'dm' ? prefs.dms : kind === 'comment' ? prefs.comments : prefs.likes)) continue
    const { type, relation } = body.notification
    // A stale DM rule must never turn feedback, receipts or edits into messages.
    if (
      kind === 'dm' &&
      (type === 'm.reaction' ||
        (relation?.relType &&
          ['m.replace', 'm.annotation', 'm.thread', 'au.heard.feedback'].includes(
            relation.relType,
          )))
    )
      continue
    if (
      kind === 'message_reaction' &&
      (type !== 'm.room.encrypted' || relation?.relType !== 'au.heard.feedback')
    )
      continue
    const url = new URL(href, 'https://heard.invalid')
    const chat = kind === 'dm' || kind === 'message_reaction'
    if (
      chat
        ? url.pathname !== `/dm/${encodeURIComponent(roomId)}` || url.search
        : !url.searchParams.get('post') || !/^\/(g|u)\//.test(url.pathname)
    )
      continue
    // Open the original target. For encrypted chats only the conversation is known.
    let reactionTarget: MessagePushPayload['reactionTarget']
    if (kind === 'message_reaction') {
      reactionTarget = 'message'
    } else if (kind === 'like') {
      reactionTarget = context.data.focusEventId ? 'comment' : 'post'
      if (context.data.focusEventId) url.searchParams.set('event', context.data.focusEventId)
    } else {
      url.searchParams.set('event', eventId)
    }
    const sender = body.notification.sender_display_name?.trim().slice(0, 100)
    const fallback = kind === 'like' ? 'Someone' : title
    const payload: PushPayload = {
      roomId,
      eventId,
      kind,
      ...(kind === 'comment' && context.data.focusEventId ? { commentReply: true } : {}),
      ...(reactionTarget ? { reactionTarget } : {}),
      title:
        kind === 'comment' && sender
          ? sender + (context.data.focusEventId ? ' replied' : ' commented')
          : sender || fallback,
      href: url.pathname + url.search,
      unread: body.notification.counts?.unread ?? 0,
    }
    const claimed = await deps.claim(sub.pushkey, eventId)
    if (claimed === 'delivered') continue
    if (claimed === 'busy') throw new Error('Push delivery in progress; retry later.')
    let sent = false
    try {
      const outcome = await deps.send(sub, payload)
      if (outcome === 'gone') {
        await deps.remove(sub.pushkey)
        rejected.push(sub.pushkey)
      } else if (outcome === 'ok') {
        sent = true
        await deps.complete(sub.pushkey, eventId)
        await deps.touch(sub.pushkey)
      } else {
        throw new Error('Push delivery unavailable; retry later.')
      }
    } catch (error) {
      if (!sent) await deps.release(sub.pushkey, eventId)
      throw error
    }
  }
  return { rejected }
}
