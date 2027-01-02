import { enablePush, syncPushRules } from './web-push-rules'
import { z } from 'zod'
import { disablePush, watchRooms, type HeardClient } from '@heard/core'
import { pushPreferencesSchema, type PushPreferences } from '../push-preferences'

const KEY = 'heard.pushkey'
const OPT_IN = 'heard.push-opt-in'

export type PushState = 'unsupported' | 'denied' | 'off' | 'on'

export function pushState(): PushState {
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    typeof Notification === 'undefined' ||
    !('PushManager' in window)
  )
    return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  return Notification.permission === 'granted' && localStorage.getItem(KEY) ? 'on' : 'off'
}

/**
 * Asks for permission, subscribes this browser, stores the subscription with the
 * heard service, and points the homeserver at the gateway. On iPhone this works
 * once heard is added to the home screen.
 */
export async function enableNotifications(heard: HeardClient): Promise<PushState> {
  if (pushState() === 'unsupported') return 'unsupported'
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off'
  const registration = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  const publicKey = process.env['NEXT_PUBLIC_VAPID_PUBLIC_KEY'] ?? ''
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }))
  await registerSubscription(heard, subscription)
  restorations.delete(heard)
  return 'on'
}

const subscriptionResult = z.object({ pushkey: z.string().min(1), gatewayUrl: z.string().url() })

async function registerSubscription(
  heard: HeardClient,
  subscription: PushSubscription,
): Promise<void> {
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
  if (!res.headers.get('content-type')?.includes('application/json'))
    throw new Error('Invalid subscription response.')
  const { pushkey, gatewayUrl } = subscriptionResult.parse(await res.json())
  await syncPushRules(heard.matrix)
  await enablePush(heard.matrix, { pushkey, gatewayUrl, deviceName: 'heard web' })
  localStorage.setItem(KEY, pushkey)
  localStorage.setItem(OPT_IN, 'on')
}

const restorations = new WeakMap<
  HeardClient,
  { checkedAt: number; running: boolean; pending: Promise<PushState> }
>()

/** Reconcile opted-in devices without prompting or creating a new browser subscription. */
export async function restoreNotifications(
  heard: HeardClient,
  { force = false } = {},
): Promise<PushState> {
  const state = pushState()
  if (state === 'unsupported' || state === 'denied' || Notification.permission !== 'granted')
    return state
  if (localStorage.getItem(OPT_IN) === 'off') return 'off'
  const previous = restorations.get(heard)
  if (previous && (previous.running || (!force && Date.now() - previous.checkedAt < 5 * 60_000)))
    return previous.pending
  const pending = (async (): Promise<PushState> => {
    await navigator.serviceWorker.register('/sw.js')
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.getSubscription()
    if (!subscription) {
      localStorage.removeItem(KEY)
      return 'off'
    }
    // The browser can retain a subscription after the gateway or Matrix pusher
    // lost it. Upserting repairs both, using the same endpoint and account.
    await registerSubscription(heard, subscription)
    return 'on'
  })()
  const restoration = { checkedAt: Date.now(), running: true, pending }
  restorations.set(heard, restoration)
  try {
    return await pending
  } catch (error) {
    restorations.delete(heard)
    throw error
  } finally {
    restoration.running = false
  }
}

export async function disableNotifications(heard: HeardClient): Promise<void> {
  // Let an in-flight repair finish before removing its registrations.
  await restorations.get(heard)?.pending.catch(() => undefined)
  restorations.delete(heard)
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
  localStorage.setItem(OPT_IN, 'off')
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
  let retryAfter = 0
  let failures = 0
  const run = async () => {
    if (running || !heard.isStarted || Date.now() < retryAfter) return
    running = true
    try {
      // Refresh previously installed workers so existing devices stop generic alerts.
      await syncPushRules(heard.matrix)
      await restoreNotifications(heard)
      failures = 0
      retryAfter = 0
    } catch (error) {
      // A busy room must not turn a rejected optional notification update into
      // a request on every timeline event. Retry without interrupting chat sync.
      failures += 1
      retryAfter = Date.now() + Math.min(300_000, 30_000 * 2 ** Math.min(failures - 1, 4))
      console.warn('Heard notification rules could not be updated; retry delayed.', error)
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
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule()
  })
  window.setInterval(schedule, 30_000)
  schedule()
}
