/* Event metadata only: private message and comment text never reach this worker. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

function notificationUrl(value) {
  try {
    const url = new URL(value, self.location.origin)
    if (url.origin !== self.location.origin || !/^\/(dm|g|u)\/[^/]+$/.test(url.pathname))
      return '/notifications'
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
  if (!data?.eventId || !data.roomId || !['dm', 'comment', 'like'].includes(data.kind)) return
  const body =
    data.kind === 'dm'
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
      tag: `${data.roomId}:${data.eventId}`,
      renotify: false,
      data: { href: notificationUrl(data.href) },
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
