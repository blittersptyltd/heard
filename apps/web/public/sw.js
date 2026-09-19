/* heard service worker: Web Push only. Payloads carry ids and a count, never message text. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = { roomId: null, eventId: null, unread: 0 }
  try {
    data = Object.assign(data, event.data ? event.data.json() : {})
  } catch {
    // keep defaults
  }
  const body = data.unread > 1 ? `${data.unread} new messages` : 'New message'
  event.waitUntil(
    self.registration.showNotification('heard', {
      body,
      tag: data.roomId || 'heard',
      renotify: true,
      data,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const roomId = event.notification.data && event.notification.data.roomId
  const url = roomId ? `/open/${encodeURIComponent(roomId)}` : '/home'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(url)
          return client.focus()
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})
