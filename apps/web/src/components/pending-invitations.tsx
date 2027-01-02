'use client'

import { useEffect, useRef, useState } from 'react'
import type { HeardClient } from '@heard/core'
import {
  pendingInvitations,
  incomingInvitation,
  type InviteReceipt,
  type PendingInvitation,
} from '@/lib/client/invites-api'
import { SettingsSection } from './workspace-layout'

export function PendingInvitations({
  heard,
  receipt,
}: {
  heard: HeardClient
  receipt?: InviteReceipt
}) {
  const section = useRef<HTMLDivElement>(null)
  const [rows, setRows] = useState<PendingInvitation[] | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [sent] = useState(() => receipt ?? incomingInvitation.get(heard))
  useEffect(() => {
    incomingInvitation.delete(heard)
  }, [heard])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let loading = false
    async function load() {
      if (loading) return
      loading = true
      try {
        const pending = await pendingInvitations(heard, signal)
        if (!signal.aborted) {
          setRows(pending)
          setError(false)
        }
      } catch {
        if (!signal.aborted) setError(true)
      } finally {
        loading = false
      }
    }
    void load()
    const refresh = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [heard, retry])

  useEffect(() => {
    if (!sent || !section.current) return
    section.current.focus({ preventScroll: true })
    section.current.scrollIntoView({ block: 'start' })
  }, [sent])

  if (!sent && !rows?.length && !error) return null
  return (
    <div
      id="invitations"
      ref={section}
      role="region"
      aria-label="Pending invitations"
      tabIndex={-1}
      className="scroll-mt-24 rounded-2xl"
    >
      <SettingsSection title="Pending invitations">
        {sent && (
          <p role="status" className="mt-2 text-sm">
            {sent.unlisted
              ? 'Invitation sent. We couldn’t add it to the list. No need to send it again.'
              : 'Invitation sent.'}
          </p>
        )}
        {error ? (
          <div className="mt-2 text-sm">
            <p role="alert">Couldn’t load pending invitations.</p>
            <button
              className="min-h-11 underline"
              onClick={() => {
                setError(false)
                setRetry((n) => n + 1)
              }}
            >
              Refresh list
            </button>
          </div>
        ) : !rows ? (
          <p className="mt-2 text-sm" role="status">
            Loading invitations…
          </p>
        ) : !rows.length ? (
          <p className="mt-2 text-sm">No pending invitations.</p>
        ) : (
          <ul className="mt-2 divide-y divide-gray-500/20">
            {rows.map((row) => (
              <li
                key={row.sent_at + row.sent_label}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm"
              >
                <div>
                  <p className="font-medium">{row.sent_label}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Sent{' '}
                    <time dateTime={row.sent_at}>
                      {new Date(row.sent_at).toLocaleString(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </time>
                  </p>
                </div>
                <p className="text-xs text-muted-foreground">
                  Expires{' '}
                  <time dateTime={row.expires_at}>
                    {new Date(row.expires_at).toLocaleDateString(undefined, {
                      dateStyle: 'medium',
                    })}
                  </time>
                </p>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>
    </div>
  )
}
