'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { requestDeviceApproval } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { AuthShell } from '@/components/auth-form'

/** A new device waits here for one tap on an existing device. Recovery key is the other way in. */
export default function DeviceApprovePage() {
  const router = useRouter()
  const [state, setState] = useState<'waiting' | 'done' | 'timeout' | 'error'>('waiting')
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    ensureStarted()
      .then(async (heard) => {
        if (!heard) {
          router.replace('/login')
          return
        }
        await requestDeviceApproval(heard.matrix, 'heard web', 10 * 60 * 1000)
        setState('done')
        router.replace('/home')
      })
      .catch((err: Error) => setState(/in time/.test(err.message) ? 'timeout' : 'error'))
  }, [router])

  return (
    <AuthShell
      title="Approve this device"
      intro="Open heard on a device you already use. It will ask whether this is you; tap Approve there."
    >
      <p data-testid="approve-state" className="mt-6 text-sm text-gray-600 dark:text-gray-300">
        {state === 'waiting'
          ? 'Waiting for your other device…'
          : state === 'done'
            ? 'Approved. Loading your messages…'
            : state === 'timeout'
              ? 'No device approved in time.'
              : 'Something went wrong.'}
      </p>
      <p className="mt-8 text-sm">
        No other device handy?{' '}
        <Link href="/recovery/restore" className="underline">
          Use your recovery key instead
        </Link>
        .
      </p>
    </AuthShell>
  )
}
