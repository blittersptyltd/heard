'use client'

import { CloseIconButton } from './close-icon-button'
import { useEffect, useState, useRef, useId } from 'react'
import type { HeardClient } from '@heard/core'
import { sendEmailInvite } from '@/lib/client/invites-api'
import { Field, FormError, PrimaryButton } from '@/components/auth-form'

export function InviteContent({
  heard,
  owner = false,
}: {
  heard: HeardClient | null
  owner?: boolean
}) {
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useRef<{ email: string; id: string } | null>(null)
  const sending = useRef(false)
  const emailId = useId()

  async function send(event: React.FormEvent) {
    event.preventDefault()
    if ((!heard && !owner) || sending.current) return
    const recipient = email.trim()
    sending.current = true
    setBusy(true)
    setError(null)
    try {
      if (request.current?.email !== recipient)
        request.current = { email: recipient, id: crypto.randomUUID() }
      await sendEmailInvite(heard, recipient, request.current.id)
      setSentTo(recipient)
      setEmail('')
      request.current = null
    } catch (err) {
      const code = err instanceof Error ? err.message : ''
      setError(
        code === 'invalid_input'
          ? 'Enter a valid email address.'
          : code === 'too_many_invites'
            ? 'You’ve sent quite a few invitations today. Try again tomorrow.'
            : code === 'invite_retry_expired'
              ? 'That invitation can no longer be retried. Please send a new invitation.'
              : 'Could not send the invitation. Please try again.',
      )
      if (code === 'invite_retry_expired') request.current = null
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <form onSubmit={send} className="space-y-5">
      <p className="text-sm text-gray-600 dark:text-gray-300">
        We’ll email them a link to join you on Heard.
      </p>
      <Field
        label="Email address"
        id={emailId}
        type="email"
        autoComplete="email"
        value={email}
        onChange={setEmail}
      />
      <FormError message={error} />
      {sentTo && (
        <p role="status" className="text-sm">
          Invitation sent to {sentTo}.
        </p>
      )}
      <PrimaryButton disabled={busy || (!heard && !owner) || !email.trim()}>
        {busy ? 'Sending…' : 'Send invite'}
      </PrimaryButton>
    </form>
  )
}

export function InviteDialog({
  heard,
  open,
  onClose,
}: {
  heard: HeardClient | null
  open: boolean
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal()
    if (!open && dialog.current?.open) dialog.current.close()
  }, [open])
  return (
    <dialog ref={dialog} className="invite-dialog" aria-labelledby={title} onClose={onClose}>
      <div className="flex items-center justify-between gap-4">
        <h2 id={title} className="text-xl font-semibold">
          Invite someone
        </h2>
        <CloseIconButton onClick={onClose} />
      </div>
      {open && <InviteContent heard={heard} />}
    </dialog>
  )
}
