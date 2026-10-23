'use client'

import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import {
  disableNotifications,
  enableNotifications,
  pushState,
  type PushState,
} from '@/lib/client/push'

export function NotificationsToggle({ heard }: { heard: HeardClient | null }) {
  const [state, setState] = useState<PushState>('off')
  useEffect(() => {
    // Browser permissions are unavailable during SSR. Read them after hydration
    // so a denied permission cannot cause React to replace the settings page.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(pushState())
  }, [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (state === 'unsupported') {
    return (
      <div className="rounded-lg border border-gray-200 p-4 text-sm text-gray-500 dark:border-gray-800 dark:text-gray-400">
        Notifications need heard on your home screen. On iPhone: Share → Add to Home Screen, then
        open it from there.
      </div>
    )
  }
  return (
    <div className="flex items-center justify-between rounded-lg border border-gray-200 p-4 dark:border-gray-800">
      <div>
        <p className="font-medium">Notifications</p>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {state === 'on'
            ? 'On for this device. Only "new message" and a count leave the server.'
            : state === 'denied'
              ? 'Blocked in your browser settings.'
              : 'Off for this device.'}
        </p>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
      </div>
      {state !== 'denied' ? (
        <button
          type="button"
          data-testid="notifications-toggle"
          disabled={busy || !heard}
          onClick={async () => {
            if (!heard) return
            setBusy(true)
            setError(null)
            try {
              if (state === 'on') {
                await disableNotifications(heard)
                setState('off')
              } else setState(await enableNotifications(heard))
            } catch {
              setError('Could not change notifications. Try again.')
            } finally {
              setBusy(false)
            }
          }}
          className="h-10 rounded-lg border border-gray-300 px-4 text-sm dark:border-gray-700"
        >
          {busy ? '…' : state === 'on' ? 'Turn off' : 'Turn on'}
        </button>
      ) : null}
    </div>
  )
}
