/* Event metadata only: private message and comment text never reach this worker. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

function notificationUrl(value) {
  try {
    const url = new URL(value, self.location.origin)
    if (url.origin !== self.location.origin) return '/notifications'
    if (url.pathname === '/settings/devices') {
      const approval = url.searchParams.get('approval')
      return approval && /^[0-9a-f-]{36}$/i.test(approval)
        ? `/settings/devices?approval=${encodeURIComponent(approval)}`
        : '/settings/devices'
    }
    if (!/^\/(dm|messages|g|u)\/[^/]+$/.test(url.pathname)) return '/notifications'
    return url.pathname + url.search
  } catch {
    return '/notifications'
  }
}

self.addEventListener('push', (event) => {
  let data
  try {
    data = event.data?.json()
  } catch {
    return
  }
  const approval = data?.kind === 'device_approval'
  if (
    !data?.eventId ||
    (approval
      ? !Number.isFinite(data.expiresAt)
      : !data.roomId || !['dm', 'comment', 'like'].includes(data.kind))
  )
    return
  const expired = approval && data.expiresAt <= Date.now()
  const body = approval
    ? expired
      ? 'This sign-in request has expired'
      : 'A new device is asking to sign in. Open Heard to review.'
    : data.kind === 'dm'
      ? 'New direct message'
      : data.kind === 'comment'
        ? 'Someone commented on your post'
        : 'Someone liked your post or comment'
  // Dedupe upstream. Every delivered Web Push must display a notification on
  // Safari; suppressing one silently can revoke the subscription. Stable tags
  // replace an existing alert without buzzing again on ambiguous retries.
  event.waitUntil(
    self.registration.showNotification(data.title || 'heard', {
      body,
      tag: approval ? data.eventId : `${data.roomId}:${data.eventId}`,
      renotify: false,
      data: { href: expired ? '/settings/devices' : notificationUrl(data.href) },
      icon: '/icon-192.png',
      badge: '/icon-192.png',
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = notificationUrl(event.notification.data?.href)
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          await client.navigate(url)
          return client.focus()
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})
