'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { operatorHeaders } from '@/lib/client/operator-api'
import type { HeardClient } from '@heard/core'
import type { InviteRequest, InviteRequestPage } from '@/lib/invite-request-schema'
import { FormError } from './auth-form'

const button =
  'inline-flex border border-gray-300 dark:border-gray-700 hover:bg-gray-500/10 min-h-11 items-center justify-center rounded-full px-4 text-sm disabled:opacity-50'
const labels: Record<InviteRequest['status'], string> = {
  pending: 'Awaiting review',
  sending: 'Sending invitation',
  failed: 'Email needs retry',
  invited: 'Invitation sent',
  declined: 'Declined',
}
export function InviteRequestQueue({
  data,
  busy,
  onReview,
}: {
  data: InviteRequestPage
  busy: boolean
  onReview: (id: string, action: 'approve' | 'decline') => void
}) {
  return data.requests.length ? (
    <ul className="mt-4 divide-y divide-gray-200 dark:divide-gray-800">
      {data.requests.map((request) => (
        <li key={request.id} className="space-y-4 py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="break-words font-semibold">{request.name}</h3>
              <p className="break-all text-sm text-gray-600 dark:text-gray-300">{request.email}</p>
            </div>
            <span className="rounded-full bg-gray-500/10 px-3 py-1 text-xs">
              {labels[request.status]}
            </span>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
            {request.reason}
          </p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Requested {new Date(request.created_at).toLocaleString()}
          </p>
          {request.status === 'failed' && (
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Approved, but email delivery wasn’t confirmed. Retry to send the invitation.
            </p>
          )}
          {request.status === 'sending' && (
            <p className="text-sm text-gray-600 dark:text-gray-300">
              If sending was interrupted, you can retry after two minutes.
            </p>
          )}
          {['pending', 'failed', 'sending'].includes(request.status) && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="heard-glass-action min-h-11 rounded-full px-4 text-sm disabled:opacity-50"
                disabled={busy}
                onClick={() => onReview(request.id, 'approve')}
              >
                {request.status === 'pending' ? 'Approve and send invite' : 'Retry sending'}
              </button>
              {request.status === 'pending' && (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => onReview(request.id, 'decline')}
                >
                  Decline
                </button>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  ) : (
    <p className="mt-5 text-sm text-gray-500 dark:text-gray-400">No requests here.</p>
  )
}

export function AdminInviteRequests({ heard }: { heard: HeardClient | null }) {
  const [data, setData] = useState<InviteRequestPage | null>(null)
  const [history, setHistory] = useState(false)
  const [page, setPage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const request = useRef(0)
  const sending = useRef(false)
  const api = useCallback(
    async (body?: unknown) => {
      const response = await fetch(
        `/api/operator/invite-requests?history=${history ? 1 : 0}&page=${page}`,
        {
          method: body ? 'POST' : 'GET',
          cache: 'no-store',
          headers: {
            ...operatorHeaders(heard),
            'Content-Type': 'application/json',
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
      )
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Could not load invite requests.')
      return result
    },
    [heard, history, page],
  )
  const refresh = useCallback(async () => {
    const version = ++request.current
    try {
      const result = (await api()) as InviteRequestPage
      if (version === request.current) {
        if (!result.requests.length && page > 0) setPage(page - 1)
        else setData(result)
      }
    } catch (error) {
      if (version === request.current)
        setError(error instanceof Error ? error.message : 'Could not load requests.')
    } finally {
      if (version === request.current) setLoading(false)
    }
  }, [api, page])
  useEffect(() => {
    const requests = request
    // Refresh only updates state after the network request has settled.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    const interval = window.setInterval(() => {
      if (!sending.current) void refresh()
    }, 60000)
    const onFocus = () => {
      if (!sending.current) void refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      ++requests.current
      clearInterval(interval)
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])
  async function review(id: string, action: 'approve' | 'decline') {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError(null)
    setNotice('')
    try {
      setNotice((await api({ id, action })).message)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not review request.')
    } finally {
      await refresh()
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <section
      aria-labelledby="invite-requests-heading"
      className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-950"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="invite-requests-heading" className="text-lg font-semibold">
          Invite requests{data ? ` (${data.total})` : ''}
        </h2>
        <button
          type="button"
          className={button}
          disabled={busy || loading}
          onClick={() => {
            setError(null)
            void refresh()
          }}
        >
          Refresh
        </button>
      </div>
      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
        Review who wants to join. Approval emails a single-use invitation, valid for seven days.
      </p>
      <div className="mt-4 flex flex-wrap gap-2" aria-label="Request filters">
        {[false, true].map((value) => (
          <button
            key={String(value)}
            type="button"
            aria-pressed={history === value}
            className={`${button} ${history === value ? 'bg-gray-500/15 font-semibold' : ''}`}
            disabled={busy}
            onClick={() => {
              if (history !== value) {
                setHistory(value)
                setPage(0)
                setData(null)
                setLoading(true)
                setError(null)
                setNotice('')
              }
            }}
          >
            {value ? 'Reviewed' : 'Needs attention'}
          </button>
        ))}
      </div>
      <div className="mt-4">
        <FormError message={error} />
      </div>
      {notice && (
        <p role="status" className="mt-4 text-sm">
          {notice}
        </p>
      )}
      {loading && (
        <p role="status" className="mt-5 text-sm">
          Loading requests…
        </p>
      )}
      {data && (
        <InviteRequestQueue
          data={data}
          busy={busy}
          onReview={(id, action) => void review(id, action)}
        />
      )}
      {data && (page > 0 || (page + 1) * 25 < data.total) && (
        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            className={button}
            disabled={busy || page === 0}
            onClick={() => {
              setPage(page - 1)
              setData(null)
              setLoading(true)
            }}
          >
            Previous
          </button>
          <span className="text-sm">Page {page + 1}</span>
          <button
            type="button"
            className={button}
            disabled={busy || (page + 1) * 25 >= data.total}
            onClick={() => {
              setPage(page + 1)
              setData(null)
              setLoading(true)
            }}
          >
            Next
          </button>
        </div>
      )}
    </section>
  )
}
