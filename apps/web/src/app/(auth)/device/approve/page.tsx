'use client'
import { resumeOAuthRequest } from '@/lib/client/profile-oauth'
import { profileExtension } from '@/plugins/installed-profile'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { requestDeviceApproval } from '@heard/core'
import { deferDeviceVerification } from '@/lib/client/device-installation'
import { ensureStarted } from '@/lib/client/heard'
import { loadSession } from '@/lib/client/session'
import { approvalRequest } from '@/lib/client/device-requests'
import { DeviceVerification, type VerificationStep } from '@/components/device-verification'
import { approvalOption } from '@/lib/client/approval-options'

/** A new device waits here for one tap on an existing device. Recovery key is the other way in. */
export default function DeviceApprovePage() {
  const router = useRouter()
  const [state, setState] = useState<VerificationStep>('checking')
  const [attempt, setAttempt] = useState({ manual: false })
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
    let active = true
    ensureStarted()
      .then(async (heard) => {
        if (!active) return
        if (!heard) {
          router.replace('/login')
          return
        }
        const option = await approvalOption(heard)
        if (!active) return
        if (option !== 'available' && (!attempt.manual || option === 'none')) {
          setState(option)
          return
        }
        setState('waiting')
        // Register the encrypted response listener before another device can approve.
        const waiting = requestDeviceApproval(heard.matrix, 'heard web', 10 * 60 * 1000)
        let alertId: string | undefined
        let finished = false
        const notify = async () => {
          for (let retry = 0; retry < 3 && active && !finished; retry++) {
            try {
              const result = await approvalRequest(heard, 'POST')
              alertId = result.request?.id
              if (!active || finished) return
              if (result.failed > 0 && retry < 2) {
                await new Promise((resolve) => window.setTimeout(resolve, 2000))
                continue
              }
              setPushNotice(
                result.delivered > 0
                  ? 'A sign-in alert was sent to your other devices.'
                  : result.failed > 0
                    ? 'The alert couldn’t be delivered. You can still open Heard to approve.'
                    : 'No push alert was sent. You can still open Heard to approve.',
              )
              return
            } catch {
              if (retry < 2 && !finished) {
                await new Promise((resolve) => window.setTimeout(resolve, 2000))
                continue
              }
              if (active && !finished)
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
        if (!active) return
        setState('done')
        window.location.href =
          resumeOAuthRequest() ?? profileExtension?.destinationAfterLogin() ?? '/home'
      })
      .catch((err: unknown) => {
        if (active)
          setState(err instanceof Error && /in time/.test(err.message) ? 'timeout' : 'error')
      })
    return () => {
      active = false
    }
  }, [router, attempt])

  return (
    <DeviceVerification
      step={state}
      notice={pushNotice}
      onRetry={() => {
        setAttempt({ manual: state === 'unknown' || state === 'inactive' })
        setState('checking')
        setPushNotice(null)
      }}
      onSkip={() => void skipForNow()}
    />
  )
}
