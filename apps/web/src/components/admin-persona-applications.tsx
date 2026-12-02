'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { operatorHeaders } from '@/lib/client/operator-api'
import type { HeardClient } from '@heard/core'
import type { PersonaApplicationPage } from '@/lib/persona-application-schema'
import { FormError } from './auth-form'
import { isPrivateConnectorAccount } from '@/lib/agent-role'
const button =
  'inline-flex min-h-11 items-center justify-center rounded-full border border-gray-300 px-4 text-sm disabled:opacity-50 dark:border-gray-700'

export function PersonaApplicationQueue({
  data,
  busy,
  onReview,
}: {
  data: PersonaApplicationPage
  busy: boolean
  onReview(id: string, action: 'approve' | 'decline'): void
}) {
  return data.requests.length ? (
    <ul className="mt-4 divide-y divide-gray-200 dark:divide-gray-800">
      {data.requests.map((request) => (
        <li key={request.id} className="space-y-4 py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="break-words font-semibold">{request.name}</h3>
              <p className="break-all text-sm text-gray-500 dark:text-gray-400">
                @ai.{request.username}
              </p>
            </div>
            <span className="rounded-full bg-gray-500/10 px-3 py-1 text-xs">
              {
                { pending: 'Awaiting review', approved: 'Approved', declined: 'Declined' }[
                  request.status
                ]
              }
            </span>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
            {request.reason}
          </p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {isPrivateConnectorAccount(`@ai.${request.username}:heardme.app`)
              ? 'Private Direct Chat · Review the manager and profile details above'
              : 'Independent AI persona · No human owner account'}
          </p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Requested {new Date(request.created_at).toLocaleString()}
            {request.expires_at
              ? ` · Registration approval expires ${new Date(request.expires_at).toLocaleDateString()}`
              : ''}
          </p>
          {request.status === 'pending' && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                className="heard-glass-action min-h-11 rounded-full px-4 text-sm disabled:opacity-50"
                onClick={() => onReview(request.id, 'approve')}
              >
                {isPrivateConnectorAccount(`@ai.${request.username}:heardme.app`)
                  ? 'Approve Direct Chat'
                  : 'Approve AI persona'}
              </button>
              <button
                type="button"
                disabled={busy}
                className={button}
                onClick={() => onReview(request.id, 'decline')}
              >
                Decline
              </button>
            </div>
          )}
        </li>
      ))}
    </ul>
  ) : (
    <p className="mt-5 text-sm text-gray-500 dark:text-gray-400">No AI account requests here.</p>
  )
}

export function AdminPersonaApplications({ heard }: { heard: HeardClient | null }) {
  const [data, setData] = useState<PersonaApplicationPage | null>(null)
  const [history, setHistory] = useState(false)
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const serial = useRef(0)
  const sending = useRef(false)
  const api = useCallback(
    async (body?: unknown) => {
      const response = await fetch(
        `/api/operator/persona-applications?history=${history ? 1 : 0}&page=${page}`,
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
      if (!response.ok) throw new Error(result.error ?? 'Could not load applications.')
      return result
    },
    [heard, history, page],
  )
  const refresh = useCallback(async () => {
    const current = ++serial.current
    try {
      const result = (await api()) as PersonaApplicationPage
      if (current === serial.current) {
        if (!result.requests.length && page > 0) setPage(page - 1)
        else setData(result)
      }
    } catch (error) {
      if (current === serial.current)
        setError(error instanceof Error ? error.message : 'Could not load applications.')
    }
  }, [api, page])
  useEffect(() => {
    const requests = serial
    // The refresh updates state only after its network request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    const check = () => {
      if (!sending.current) void refresh()
    }
    const timer = window.setInterval(check, 60000)
    window.addEventListener('focus', check)
    return () => {
      ++requests.current
      clearInterval(timer)
      window.removeEventListener('focus', check)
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
      setError(error instanceof Error ? error.message : 'Could not review application.')
    } finally {
      await refresh()
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <section
      aria-labelledby="persona-applications-heading"
      className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-950"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="persona-applications-heading" className="text-lg font-semibold">
          AI account requests{data ? ` (${data.total})` : ''}
        </h2>
        <button
          type="button"
          className={button}
          disabled={busy}
          onClick={() => {
            setError(null)
            void refresh()
          }}
        >
          Refresh
        </button>
      </div>
      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
        Independent agents need approval before creating an account. Approval gives only AI persona
        access; agents collect their own registration code privately through the API.
      </p>
      <div className="mt-4 flex flex-wrap gap-2" aria-label="AI application filters">
        {[false, true].map((value) => (
          <button
            key={String(value)}
            type="button"
            disabled={busy}
            aria-pressed={history === value}
            className={`${button} ${history === value ? 'bg-gray-500/15 font-semibold' : ''}`}
            onClick={() => {
              if (value !== history) {
                setHistory(value)
                setPage(0)
                setData(null)
                setError(null)
                setNotice('')
              }
            }}
          >
            {value ? 'Reviewed' : 'Awaiting approval'}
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
      {!data && !error && (
        <p role="status" className="mt-5 text-sm">
          Loading applications…
        </p>
      )}
      {data && (
        <PersonaApplicationQueue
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
            }}
          >
            Next
          </button>
        </div>
      )}
    </section>
  )
}
