'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { listDevices, signOutDevice, type DeviceSummary } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { AuthShell, FormError } from '@/components/auth-form'

export default function DevicesPage() {
  const { heard } = useHeard()
  const version = useRoomsVersion(heard)
  const [devices, setDevices] = useState<DeviceSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    if (!heard) return
    listDevices(heard.matrix)
      .then(setDevices)
      .catch(() => setError('Could not load devices.'))
  }, [heard, version])

  async function signOut(device: DeviceSummary): Promise<void> {
    if (!heard) return
    const password = window.prompt(
      `Sign out “${device.displayName ?? device.deviceId}”? Enter your password to confirm.`,
    )
    if (!password) return
    setBusy(device.deviceId)
    setError(null)
    try {
      await signOutDevice(heard.matrix, device.deviceId, password)
      setDevices(await listDevices(heard.matrix))
    } catch {
      setError('Could not sign that device out. Check your password.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <AuthShell
      title="Your devices"
      intro="Every device signed in as you. Verified devices hold your keys; unverified ones cannot read your history until you approve them."
    >
      <Link href="/home" className="mt-2 text-sm underline">
        ← Home
      </Link>
      <FormError message={error} />
      <ul data-testid="devices" className="mt-6 divide-y divide-gray-200 dark:divide-gray-800">
        {(devices ?? []).map((d) => (
          <li key={d.deviceId} data-testid="device-row" className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">
                {d.displayName ?? d.deviceId}
                {d.current ? <span className="ml-2 text-xs text-gray-500">this device</span> : null}
              </p>
              <p className="font-mono text-xs text-gray-500 dark:text-gray-400">
                {d.deviceId}
                {d.lastSeenTs ? ` · ${new Date(d.lastSeenTs).toLocaleString()}` : ''}
              </p>
            </div>
            <span
              data-testid={`verified-${d.deviceId}`}
              className={`text-xs ${d.verified ? 'text-green-700 dark:text-green-400' : 'text-amber-700 dark:text-amber-400'}`}
            >
              {d.verified ? 'Verified' : 'Unverified'}
            </span>
            {!d.current ? (
              <button
                type="button"
                disabled={busy === d.deviceId}
                onClick={() => signOut(d)}
                className="text-xs text-red-600 underline"
              >
                Sign out
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </AuthShell>
  )
}
