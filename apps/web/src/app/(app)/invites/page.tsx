'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useHeard } from '@/lib/client/use-heard'
import {
  createInvite,
  inviteLink,
  listInvites,
  revokeInvite,
  type Invite,
} from '@/lib/client/invites-api'
import { FormError, PrimaryButton } from '@/components/auth-form'

export default function InvitesPage() {
  const { heard } = useHeard()
  const [invites, setInvites] = useState<Invite[] | null>(null)
  const [latest, setLatest] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!heard) return
    listInvites(heard)
      .then(setInvites)
      .catch(() => setError('Could not load your invites.'))
  }, [heard])

  async function make(): Promise<void> {
    if (!heard) return
    setBusy(true)
    setError(null)
    try {
      const invite = await createInvite(heard)
      setInvites((list) => [invite, ...(list ?? [])])
      setLatest(invite.code)
      await share(invite.code)
    } catch (err) {
      setError(
        err instanceof Error && err.message === 'invite_429'
          ? 'You already have ten live invites. Revoke one first.'
          : 'Could not create an invite. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function share(code: string): Promise<void> {
    const url = inviteLink(code)
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Join me on heard', text: 'Join me on heard', url })
      } else {
        await navigator.clipboard.writeText(url)
        setCopied(code)
      }
    } catch {
      // cancelled
    }
  }

  async function revoke(code: string): Promise<void> {
    if (!heard) return
    setBusy(true)
    try {
      await revokeInvite(heard, code)
      setInvites((list) => (list ?? []).filter((i) => i.code !== code))
    } catch {
      setError('Could not revoke that invite.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col p-6 lg:p-8">
      <Link href="/home" className="mb-4 -ml-2 self-start text-sm text-gray-500">
        ← Home
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Invite family and friends</h1>
      <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
        Each link lets five people join and lasts thirty days. heard has no public signup; the
        people you invite are the only way in.
      </p>
      <div className="mt-6">
        <PrimaryButton type="button" disabled={busy || !heard} onClick={make}>
          {busy ? 'Working…' : 'Create an invite link'}
        </PrimaryButton>
      </div>
      <FormError message={error} />
      {latest ? (
        <p
          data-testid="invite-link"
          className="mt-3 text-sm break-all text-gray-600 dark:text-gray-300"
        >
          {inviteLink(latest)}
        </p>
      ) : null}

      <section className="mt-8">
        <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Your live invites</h2>
        {invites === null ? null : invites.length === 0 ? (
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">None yet.</p>
        ) : (
          <ul data-testid="invites" className="mt-2 divide-y divide-gray-200 dark:divide-gray-800">
            {invites.map((i) => (
              <li key={i.code} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-sm">{i.code}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {i.uses_left} {i.uses_left === 1 ? 'use' : 'uses'} left
                    {i.expires_at ? `, until ${new Date(i.expires_at).toLocaleDateString()}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => share(i.code)}
                  className="h-10 rounded-lg border border-gray-300 px-3 text-sm dark:border-gray-700"
                >
                  {copied === i.code ? 'Copied' : 'Share'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => revoke(i.code)}
                  className="h-10 px-2 text-sm text-red-600 underline"
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
