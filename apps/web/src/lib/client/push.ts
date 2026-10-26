import { disablePush, enablePush, syncPushRules, watchRooms, type HeardClient } from '@heard/core'
import { pushPreferencesSchema, type PushPreferences } from '../push-preferences'

const KEY = 'heard.pushkey'

export type PushState = 'unsupported' | 'denied' | 'off' | 'on'

export function pushState(): PushState {
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  )
    return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  return localStorage.getItem(KEY) ? 'on' : 'off'
}

/**
 * Asks for permission, subscribes this browser, stores the subscription with the
 * heard service, and points the homeserver at the gateway. On iPhone this works
 * once heard is added to the home screen.
 */
export async function enableNotifications(heard: HeardClient): Promise<PushState> {
  if (pushState() === 'unsupported') return 'unsupported'
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return 'denied'
  const registration = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  const publicKey = process.env['NEXT_PUBLIC_VAPID_PUBLIC_KEY'] ?? ''
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }))
  const json = subscription.toJSON()
  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
    },
    body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
  })
  if (!res.ok) throw new Error(`subscribe_${res.status}`)
  const { pushkey, gatewayUrl } = (await res.json()) as { pushkey: string; gatewayUrl: string }
  await syncPushRules(heard.matrix)
  await enablePush(heard.matrix, { pushkey, gatewayUrl, deviceName: 'heard web' })
  localStorage.setItem(KEY, pushkey)
  return 'on'
}

export async function disableNotifications(heard: HeardClient): Promise<void> {
  const pushkey = localStorage.getItem(KEY)
  if (pushkey) {
    await disablePush(heard.matrix, pushkey).catch(() => undefined)
    await fetch(`/api/push/subscribe?pushkey=${encodeURIComponent(pushkey)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` },
    }).catch(() => undefined)
  }
  const registration = await navigator.serviceWorker.getRegistration('/sw.js')
  await (await registration?.pushManager.getSubscription())?.unsubscribe()
  localStorage.removeItem(KEY)
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

/** Preferences apply to all of this account's subscribed devices. */
export async function notificationPreferences(heard: HeardClient, next?: PushPreferences) {
  const response = await fetch('/api/push/preferences', {
    method: next ? 'PUT' : 'GET',
    headers: {
      Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
      ...(next ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(next ? { body: JSON.stringify(next) } : {}),
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Could not save or load notification preferences.')
  return pushPreferencesSchema.parse(await response.json())
}

const watched = new WeakSet<HeardClient>()
/** Keep classification rules current for newly joined DMs and newly created posts. */
export function watchNotificationRooms(heard: HeardClient): void {
  if (watched.has(heard)) return
  watched.add(heard)
  let pending = false
  let running = false
  let workerUpdated = false
  const run = async () => {
    if (running || !heard.isStarted) return
    running = true
    try {
      // Refresh previously installed workers so existing devices stop generic alerts.
      await syncPushRules(heard.matrix)
      if (!workerUpdated && localStorage.getItem(KEY) && 'serviceWorker' in navigator) {
        await navigator.serviceWorker.register('/sw.js')
        workerUpdated = true
      }
    } catch {
      // Transient sync failures retry; the gateway drops unclassified events.
    } finally {
      running = false
    }
  }
  const schedule = () => {
    if (pending) return
    pending = true
    window.setTimeout(() => {
      pending = false
      void run()
    }, 500)
  }
  watchRooms(heard.matrix, schedule)
  window.setInterval(schedule, 30_000)
  schedule()
}
