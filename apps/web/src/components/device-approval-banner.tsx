'use client'

import { useState } from 'react'
import { approveDevice, type HeardClient } from '@heard/core'
import { useDeviceRequests } from '@/lib/client/device-requests'

/** Shows on every signed-in page: a new device is asking to be let in. */
export function DeviceApprovalBanner({ heard }: { heard: HeardClient | null }) {
  const { requests, dismiss } = useDeviceRequests(heard)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const request = requests[0]
  if (!heard || !request) return null
  return (
    <div
      data-testid="device-request"
      className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-700 dark:bg-amber-950"
    >
      <p className="font-medium">A new device wants to sign in as you</p>
      <p className="mt-1 text-gray-700 dark:text-gray-200">
        “{request.displayName}” <span className="font-mono text-xs">({request.deviceId})</span>. If
        that is you, approve it here. If not, ignore it and change your password.
      </p>
      {error ? <p className="mt-2 text-red-600">{error}</p> : null}
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          data-testid="approve-device"
          disabled={busy === request.deviceId}
          onClick={async () => {
            setBusy(request.deviceId)
            setError(null)
            try {
              await approveDevice(heard.matrix, request.deviceId)
              dismiss(request.deviceId)
            } catch {
              setError('Could not approve. Try again.')
            } finally {
              setBusy(null)
            }
          }}
          className="h-10 rounded-lg bg-gray-900 px-4 font-medium text-white dark:bg-white dark:text-gray-900"
        >
          {busy === request.deviceId ? 'Approving…' : 'Approve'}
        </button>
        <button
          type="button"
          onClick={() => dismiss(request.deviceId)}
          className="h-10 rounded-lg border border-gray-300 px-4 dark:border-gray-700"
        >
          Ignore
        </button>
      </div>
    </div>
  )
}
