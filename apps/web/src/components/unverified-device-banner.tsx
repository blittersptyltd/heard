'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'

/**
 * This device never finished verification: the account has recovery set up, but
 * this device was neither approved by another one nor unlocked with the key.
 * Without this banner the person has no way back to those screens.
 */
export function UnverifiedDeviceBanner({ heard }: { heard: HeardClient | null }) {
  const [unverified, setUnverified] = useState(false)
  useEffect(() => {
    if (!heard) return
    let cancelled = false
    heard
      .recoveryStatus()
      .then((status) => {
        if (!cancelled) setUnverified(status.secretStorageOnServer && !status.crossSigningReady)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [heard])
  if (!unverified) return null
  return (
    <div
      data-testid="unverified-device"
      className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-700 dark:bg-amber-950"
    >
      <p className="font-medium">This device is not verified yet</p>
      <p className="mt-1 text-gray-700 dark:text-gray-200">
        Older messages stay locked until it is. Approve it from a device you already use, enter your
        recovery key, or start fresh if the key is lost.
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        <Link
          href="/device/approve"
          className="flex h-10 items-center rounded-lg bg-gray-900 px-4 font-medium text-white dark:bg-white dark:text-gray-900"
        >
          Approve from another device
        </Link>
        <Link
          href="/recovery/restore"
          data-testid="use-recovery-key"
          className="flex h-10 items-center rounded-lg border border-gray-300 px-4 dark:border-gray-700"
        >
          Use recovery key
        </Link>
      </div>
    </div>
  )
}
