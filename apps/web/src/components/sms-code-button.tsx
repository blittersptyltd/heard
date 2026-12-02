'use client'

import { useEffect, useId, useState } from 'react'
import { ComposerSubmitButton } from './composer-submit-button'
import { securityRequest, type SecurityResult } from '@/lib/client/security-api'

type Delivery = 'pending' | 'delivered' | 'failed' | 'expired' | 'unknown' | 'delayed'
const messages: Record<Delivery, string> = {
  pending: 'Code sent. Waiting for delivery confirmation…',
  delayed: 'Delivery confirmation is taking longer. Enter the code if it arrives.',
  delivered: 'SMS delivery confirmed. Enter your code below.',
  failed: 'SMS delivery failed. Try sending another code.',
  expired: 'The code has expired. Send another code.',
  unknown: 'Code sent. Delivery is unconfirmed. Enter the code if it arrives.',
}

export function SmsCodeButton({
  disabled,
  onSend,
  challengeId,
}: {
  disabled: boolean
  onSend: () => Promise<SecurityResult | void>
  challengeId?: string
}) {
  const buttonId = useId()
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<SecurityResult | null>(null)
  const [status, setStatus] = useState<Delivery>('pending')
  const [canResend, setCanResend] = useState(false)
  const active = !!challengeId && sent?.challengeId === challengeId
  const receipt = active ? sent?.deliveryReceipt : undefined
  useEffect(() => {
    if (!receipt) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let failures = 0
    const deadline = Date.now() + 600_000
    const resendTimer = setTimeout(() => setCanResend(true), 30_000)
    async function check() {
      if (Date.now() >= deadline) {
        setStatus('expired')
        return
      }
      try {
        const result = await securityRequest<{ status: Delivery }>(
          { action: 'sms.delivery', receipt },
          false,
          AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        )
        if (controller.signal.aborted) return
        setStatus(result.status)
        if (result.status !== 'pending') return
        failures = 0
      } catch {
        if (controller.signal.aborted) return
        failures++
        if (failures >= 2) setStatus('delayed')
      }
      timer = setTimeout(check, Math.min(30_000, 8000 * (failures + 1)))
    }
    timer = setTimeout(check, 2000)
    return () => {
      controller.abort()
      clearTimeout(timer)
      clearTimeout(resendTimer)
    }
  }, [receipt])

  async function send() {
    if (sending || disabled) return
    setSending(true)
    setSent(null)
    setCanResend(false)
    try {
      const result = await onSend()
      if (result) {
        setStatus(result.deliveryReceipt ? 'pending' : 'unknown')
        setSent(result)
      }
    } finally {
      setSending(false)
    }
  }
  const waiting = active && (status === 'pending' || status === 'delayed')
  const label = active ? 'Send another code' : 'Send SMS code'
  const feedback = sending ? 'Sending SMS code…' : active ? messages[status] : ''
  return (
    <div>
      <div className="flex items-center gap-3">
        <ComposerSubmitButton
          id={buttonId}
          type="button"
          onClick={() => void send()}
          label={label}
          busyLabel={sending ? 'Sending SMS code' : 'Waiting for delivery confirmation'}
          busy={sending || waiting}
          disabled={disabled}
        />
        <div className="text-sm">
          {!sending && !waiting && (
            <label className="cursor-pointer" htmlFor={buttonId}>
              {label}
            </label>
          )}
          <p role="status">{feedback}</p>
        </div>
      </div>
      {waiting && canResend && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => void send()}
          className="mt-2 min-h-11 rounded-full border border-current/20 px-4 text-sm"
        >
          Send another code
        </button>
      )}
    </div>
  )
}
