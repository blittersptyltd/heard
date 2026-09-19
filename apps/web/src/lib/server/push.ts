import 'server-only'

/** What the homeserver sends a push gateway (event_id_only format). */
export interface MatrixNotification {
  notification: {
    room_id?: string
    event_id?: string
    counts?: { unread?: number; missed_calls?: number }
    devices: {
      app_id: string
      pushkey: string
      pushkey_ts?: number
      data?: Record<string, unknown>
    }[]
    prio?: string
  }
}

/** What the browser receives. Ids and a count, nothing else. */
export interface PushPayload {
  roomId: string | null
  eventId: string | null
  unread: number
}

export interface PushSubscriptionRow {
  pushkey: string
  user_id: string
  endpoint: string
  p256dh: string
  auth: string
}

export interface PushDeps {
  find(pushkeys: string[]): Promise<PushSubscriptionRow[]>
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
  if (devices.length === 0) return { rejected: [] }
  const subs = await deps.find(devices.map((d) => d.pushkey))
  const payload: PushPayload = {
    roomId: body.notification.room_id ?? null,
    eventId: body.notification.event_id ?? null,
    unread: body.notification.counts?.unread ?? 0,
  }
  const rejected: string[] = []
  for (const device of devices) {
    const sub = subs.find((s) => s.pushkey === device.pushkey)
    if (!sub) {
      rejected.push(device.pushkey)
      continue
    }
    const outcome = await deps.send(sub, payload)
    if (outcome === 'gone') {
      await deps.remove(sub.pushkey)
      rejected.push(device.pushkey)
    } else if (outcome === 'ok') {
      await deps.touch(sub.pushkey)
    }
  }
  return { rejected }
}
