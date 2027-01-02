'use client'

import { InviteContact } from './invite-contact'
import { CloseIconButton } from './close-icon-button'
import { useEffect, useState, useRef, useId } from 'react'
import type { HeardClient } from '@heard/core'
import { sendDirectInvite, type InviteReceipt } from '@/lib/client/invites-api'
import { Field, FormError, PrimaryButton } from '@/components/auth-form'

export function InviteContent({
  heard,
  owner = false,
  onboarding = false,
  onBusyChange,
  onSentConfirmation,
  onSent,
}: {
  heard: HeardClient | null
  owner?: boolean
  onboarding?: boolean
  onBusyChange?: (value: boolean) => void
  onSentConfirmation?: () => void
  onSent?: (receipt: InviteReceipt) => void
}) {
  const [sms, setSms] = useState(false)
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [country, setCountry] = useState('')
  const [numbers, setNumbers] = useState<typeof import('@/lib/setup-country') | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useRef<{ recipient: string; id: string } | null>(null)
  const sending = useRef(false)
  const id = useId()
  const mobile = numbers?.setupMobile(phone, country)

  function clearFeedback() {
    setError(null)
    setSentTo(null)
  }

  function chooseChannel(text: boolean) {
    if (text === sms) return
    clearFeedback()
    setSms(text)
    // Keep the phone metadata off the initial People feed.
    if (text && !numbers) {
      import('@/lib/setup-country')
        .then((loaded) => {
          const region = new Intl.Locale(navigator.language).region ?? ''
          setCountry(loaded.serverCountry(region)?.code ?? 'AU')
          setNumbers(loaded)
        })
        .catch(() => {
          setSms(false)
          setError('Could not load SMS options. Try again or use email.')
        })
    }
  }

  async function send(event: React.FormEvent) {
    event.preventDefault()
    if ((!heard && !owner) || sending.current) return
    const recipient = sms ? mobile && mobile.number : email.trim()
    if (!recipient) {
      setError('Check the mobile number and country code.')
      return
    }
    const form = event.currentTarget
    let receipt: InviteReceipt
    sending.current = true
    setBusy(true)
    onBusyChange?.(true)
    clearFeedback()
    try {
      if (request.current?.recipient !== recipient)
        request.current = { recipient, id: crypto.randomUUID() }
      receipt = await sendDirectInvite(
        heard,
        sms ? { phone: recipient } : { email: recipient },
        request.current.id,
      )
      if (!onSent) setSentTo(sms && mobile ? mobile.display : recipient)
      if (sms) setPhone('')
      else setEmail('')
      request.current = null
    } catch (err) {
      const code = err instanceof Error ? err.message : ''
      const messages: Record<string, string> = {
        invalid_input: sms
          ? 'Check the mobile number and country code.'
          : 'Enter a valid email address.',
        too_many_invites: 'You’ve reached the invitation limit. Try again tomorrow.',
        invite_retry_expired:
          'That invitation can no longer be retried. Please send a new invitation.',
        sms_unavailable: 'SMS is unavailable on this server. Try email instead.',
        sms_throttled:
          'Try again in a minute. Each number can receive up to three SMS invites a day.',
        sms_failed: 'The SMS provider declined the message. Check the number or use email.',
      }
      setError(
        messages[code] ??
          (sms
            ? 'We couldn’t confirm the SMS was sent. Check with them before trying again.'
            : 'Could not send the invitation. Please try again.'),
      )
      if (code === 'invite_retry_expired') request.current = null
      return
    } finally {
      sending.current = false
      setBusy(false)
      onBusyChange?.(false)
    }
    if (form.isConnected) {
      onSent?.(receipt)
      onSentConfirmation?.()
    }
  }

  return (
    <form onSubmit={send} className="space-y-4">
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <legend className="sr-only">Send invitation by</legend>
        <div className="flex rounded-full border border-current/20 p-1">
          {['Email', 'SMS'].map((label) => (
            <label
              key={label}
              className="flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-full text-sm font-medium has-checked:bg-gray-900 has-checked:text-white has-focus-visible:outline-2 dark:has-checked:bg-gray-100 dark:has-checked:text-gray-950"
            >
              <input
                className="sr-only"
                type="radio"
                name="method"
                value={label}
                checked={sms === (label === 'SMS')}
                onChange={() => chooseChannel(label === 'SMS')}
              />
              {label}
            </label>
          ))}
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {sms
            ? 'We’ll text them a link to join you on Heard.'
            : 'We’ll email them a link to join you on Heard.'}
        </p>
        {onboarding && (
          <InviteContact
            key={sms ? 'pick-tel' : 'pick-email'}
            sms={sms}
            choose={(value) => {
              clearFeedback()
              if (sms) setPhone(value)
              else setEmail(value)
            }}
          />
        )}
        {sms ? (
          numbers ? (
            <>
              <label className="block text-sm font-medium" htmlFor={id + '-country'}>
                Country or region
                <select
                  id={id + '-country'}
                  className="mt-1 block h-12 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 text-base dark:border-gray-700 dark:bg-gray-900"
                  value={country}
                  onChange={(event) => {
                    setCountry(event.target.value)
                    clearFeedback()
                  }}
                >
                  {numbers.serverCountries.map(({ code, label, dial }) => (
                    <option key={code} value={code}>
                      {label} ({dial})
                    </option>
                  ))}
                </select>
              </label>
              <Field
                key="phone"
                label="Mobile number"
                id={id + '-phone'}
                type="tel"
                autoComplete="tel"
                value={phone}
                onChange={(value) => {
                  setPhone(value)
                  clearFeedback()
                }}
                hint={
                  mobile
                    ? 'Send to ' + mobile.display
                    : 'Enter a local number or include the country code with +.'
                }
              />
            </>
          ) : (
            <p role="status">Loading SMS options…</p>
          )
        ) : (
          <Field
            key="email"
            label="Email address"
            id={id + '-email'}
            type="email"
            autoComplete="email"
            value={email}
            onChange={(value) => {
              setEmail(value)
              clearFeedback()
            }}
          />
        )}
      </fieldset>
      <FormError message={error} />
      {sentTo && (
        <p role="status" className="text-sm wrap-anywhere">
          {sms ? 'SMS invitation sent to' : 'Invitation sent to'} {sentTo}.
        </p>
      )}
      <PrimaryButton disabled={busy || (!heard && !owner) || !(sms ? phone : email).trim()}>
        {busy ? 'Sending…' : sms ? 'Send SMS invite' : 'Send invite'}
      </PrimaryButton>
    </form>
  )
}

export function InviteDialog({
  heard,
  open,
  onClose,
  onSent,
}: {
  heard: HeardClient | null
  open: boolean
  onClose: () => void
  onSent: (receipt: InviteReceipt) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal()
    if (!open && dialog.current?.open) dialog.current.close()
  }, [open])
  return (
    <dialog ref={dialog} className="invite-dialog" aria-labelledby={title} onCancel={onClose}>
      <div className="flex items-center justify-between gap-4">
        <h2 id={title} className="text-xl font-semibold">
          Invite someone
        </h2>
        <CloseIconButton onClick={onClose} />
      </div>
      {open && (
        <InviteContent
          heard={heard}
          onSent={(receipt) => {
            if (!dialog.current?.open) return
            dialog.current.close()
            onSent(receipt)
          }}
        />
      )}
    </dialog>
  )
}
