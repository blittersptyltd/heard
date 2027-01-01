'use client'

import { useRef, useState, type FormEvent } from 'react'
import { INVITE_REQUEST_SCHEMA } from '@/lib/invite-request-schema'
import { Field, FormError, PrimaryButton } from './auth-form'

export function InviteRequestForm() {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sending = useRef(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (sending.current) return
    setError(null)
    const parsed = INVITE_REQUEST_SCHEMA.safeParse({ name, email, reason })
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check your details.')
      return
    }
    sending.current = true
    setBusy(true)
    try {
      const response = await fetch('/api/invite-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      })
      const body = await response.json()
      if (!response.ok || body.received !== true) throw new Error(body.error ?? 'server_error')
      setSent(true)
    } catch (error) {
      setError(
        error instanceof Error && error.message === 'rate_limited'
          ? 'You’ve made several requests. Please wait an hour before trying again.'
          : 'We couldn’t save your request. Please try again.',
      )
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  if (sent)
    return (
      <div
        role="status"
        className="mt-8 space-y-3 rounded-2xl border border-gray-300 p-5 dark:border-gray-700"
      >
        <h2 className="font-semibold">Request received</h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          We’ll review your request and email an invitation to{' '}
          <span className="break-all font-medium">{email.trim()}</span> if it’s approved.
        </p>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          If you’ve already requested an invite, we have your details. There’s no need to send
          another request.
        </p>
      </div>
    )
  return (
    <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
      <Field
        label="Your name"
        id="request-name"
        value={name}
        onChange={setName}
        autoComplete="name"
      />
      <Field
        label="Email address"
        id="request-email"
        type="email"
        value={email}
        onChange={setEmail}
        autoComplete="email"
      />
      <div>
        <label
          htmlFor="request-reason"
          className="block text-sm font-medium text-gray-700 dark:text-gray-200"
        >
          Why I should be invited
        </label>
        <textarea
          id="request-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={2000}
          rows={4}
          aria-describedby="request-reason-hint"
          className="mt-1 w-full rounded-lg border border-gray-300 bg-white p-3 text-base text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
        />
        <p id="request-reason-hint" className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          Tell us a little about yourself and what brings you to Heard. Only Heard admins can see
          your request.
        </p>
      </div>
      <FormError message={error} />
      <PrimaryButton disabled={busy}>{busy ? 'Sending request…' : 'Request invite'}</PrimaryButton>
      <p className="text-sm text-gray-500 dark:text-gray-400">
        Already invited? Open the link in your email or text message to create your account.
      </p>
    </form>
  )
}
