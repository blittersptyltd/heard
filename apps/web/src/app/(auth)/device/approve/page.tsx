'use client'
import { resumeOAuthRequest } from '@/lib/client/profile-oauth'
import { profileExtension } from '@/plugins/installed-profile'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { requestDeviceApproval } from '@heard/core'
import { deferDeviceVerification } from '@/lib/client/device-installation'
import { ensureStarted } from '@/lib/client/heard'
import { loadSession } from '@/lib/client/session'
import { approvalRequest } from '@/lib/client/device-requests'
import { AuthShell } from '@/components/auth-form'

/** A new device waits here for one tap on an existing device. Recovery key is the other way in. */
export default function DeviceApprovePage() {
  const router = useRouter()
  const [state, setState] = useState<'waiting' | 'done' | 'timeout' | 'error'>('waiting')
  const started = useRef(-1)

  const [attempt, setAttempt] = useState(0)
  const [pushNotice, setPushNotice] = useState<string | null>(null)

  async function skipForNow(): Promise<void> {
    const heard = await ensureStarted().catch(() => null)
    const session = heard ? { userId: heard.userId, deviceId: heard.deviceId } : loadSession()
    if (session) {
      await deferDeviceVerification(session.userId, session.deviceId).catch(() => undefined)
    }
    // Full navigation so Home reads the skip from a fresh load.
    window.location.href =
      resumeOAuthRequest() ?? profileExtension?.destinationAfterLogin() ?? '/home'
  }

  useEffect(() => {
    if (started.current === attempt) return
    started.current = attempt
    setState('waiting')
    ensureStarted()
      .then(async (heard) => {
        if (!heard) {
          router.replace('/login')
          return
        }
        // Register the encrypted response listener before another device can approve.
        const waiting = requestDeviceApproval(heard.matrix, 'heard web', 10 * 60 * 1000)
        let alertId: string | undefined
        let finished = false
        const notify = async () => {
          for (let retry = 0; retry < 3 && !finished; retry++) {
            try {
              const result = await approvalRequest(heard, 'POST')
              alertId = result.request?.id
              if (finished) return
              if (result.failed > 0 && retry < 2) {
                await new Promise((resolve) => window.setTimeout(resolve, 2000))
                continue
              }
              setPushNotice(
                result.delivered > 0
                  ? 'A sign-in alert was sent to your other devices.'
                  : result.failed > 0
                    ? 'The push alert could not be delivered. Open Heard on your other device to approve.'
                    : 'Open Heard on your other device to approve. Push alerts need notifications enabled there.',
              )
              return
            } catch {
              if (retry < 2 && !finished) {
                await new Promise((resolve) => window.setTimeout(resolve, 2000))
                continue
              }
              if (!finished)
                setPushNotice(
                  'The push alert could not be sent. Open Heard on your other device to approve.',
                )
            }
          }
        }
        const notification = notify()
        try {
          await waiting
        } finally {
          finished = true
          // A slow push provider must not delay successful encrypted device approval.
          void notification
            .then(async () => {
              if (alertId) await approvalRequest(heard, 'DELETE', alertId)
            })
            .catch(() => undefined)
        }
        setState('done')
        window.location.href =
          resumeOAuthRequest() ?? profileExtension?.destinationAfterLogin() ?? '/home'
      })
      .catch((err: Error) => setState(/in time/.test(err.message) ? 'timeout' : 'error'))
  }, [router, attempt])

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
      {pushNotice && (
        <p role="status" className="mt-3 text-sm text-gray-500">
          {pushNotice}
        </p>
      )}
      {state === 'timeout' || state === 'error' ? (
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          className="mt-4 h-10 rounded-lg border border-gray-300 px-4 text-sm dark:border-gray-700"
        >
          Ask again
        </button>
      ) : null}
      <p className="mt-8 text-sm">
        No other device handy?{' '}
        <Link href="/recovery/restore" className="underline">
          Use your recovery key instead
        </Link>
        . Lost the key too? That page can start fresh with a new one.
      </p>
      <p className="mt-3 text-sm">
        <button type="button" onClick={() => void skipForNow()} className="underline">
          Skip for now
        </button>{' '}
        and use heard without your older messages; Home will remind you.
      </p>
    </AuthShell>
  )
}
