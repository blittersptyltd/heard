'use client'
import { accountDecisions } from '@/lib/account-label'
import { AutomationSettings } from './automation-settings'
import type { Policy } from '@/lib/automation'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { HeardClient } from '@heard/core'
import { operatorHeaders, type OperatorOverview } from '@/lib/client/operator-api'

type Client = HeardClient | null
const card =
  'space-y-4 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-950'
const button = 'min-h-11 rounded-full border border-current/25 px-4 text-sm disabled:opacity-50'
const field =
  'mt-1 block min-h-11 w-full rounded-lg border border-current/30 bg-background px-3 text-base'
async function request<T>(heard: Client, path: string, body?: unknown): Promise<T> {
  const res = await fetch('/api/operator/' + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: { ...operatorHeaders(heard), 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error ?? 'Request failed.')
  return data
}
function usePanel<T>(heard: Client, path: string, poll = false, enabled = true) {
  const [result, setResult] = useState<{ heard: Client; path: string; data: T } | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const data = enabled && result?.path === path && result.heard === heard ? result.data : null
  const version = useRef(0)
  const refresh = useCallback(async () => {
    const sequence = ++version.current
    try {
      const next = await request<T>(heard, path)
      if (version.current === sequence) {
        setResult({ heard, path, data: next })
        setError('')
      }
    } catch (e) {
      if (version.current === sequence) {
        setResult(null)
        setError(e instanceof Error ? e.message : 'Could not refresh.')
      }
    }
  }, [heard, path])
  useEffect(() => {
    if (!enabled) return
    const first = window.setTimeout(refresh, 0)
    const timer = poll
      ? window.setInterval(() => {
          if (!document.hidden) void refresh()
        }, 30000)
      : undefined
    return () => {
      window.clearTimeout(first)
      version.current += 1
      window.clearInterval(timer)
    }
  }, [refresh, poll, enabled])
  async function save(body: unknown) {
    setBusy(true)
    setError('')
    try {
      await request(heard, path, body)
      await refresh()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.')
      return false
    } finally {
      setBusy(false)
    }
  }
  return { data, error, busy, refresh, save }
}
function Feedback({
  error,
  loading,
  refresh,
}: {
  error: string
  loading: boolean
  refresh: () => void
}) {
  if (error)
    return (
      <div role="alert">
        {error}{' '}
        <button className={button} onClick={refresh}>
          Retry
        </button>
      </div>
    )
  return loading ? <p role="status">Loading…</p> : null
}
type Member = {
  id: string
  email: string
  role: 'owner' | 'administrator' | 'moderator'
  active: boolean
}
const roles = { owner: 'Primary owner', administrator: 'Administrator', moderator: 'Moderator' }
export function StaffDirectory({ heard }: { heard: Client }) {
  const panel = usePanel<Member[]>(heard, 'staff')
  return <StaffDirectoryView panel={panel} />
}
type DirectoryPanel = Pick<
  ReturnType<typeof usePanel<Member[]>>,
  'data' | 'error' | 'busy' | 'refresh' | 'save'
>
export function StaffDirectoryView({ panel }: { panel: DirectoryPanel }) {
  const [email, setEmail] = useState(''),
    [role, setRole] = useState('moderator')
  async function add(e: FormEvent) {
    e.preventDefault()
    if (await panel.save({ action: 'add', email, role })) setEmail('')
  }
  return (
    <section className={card}>
      <h2 className="text-lg font-semibold">Staff access</h2>
      <Feedback {...panel} loading={!panel.data} />
      <ul className="divide-y divide-current/10">
        {panel.data?.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <strong className="break-all">{m.email}</strong>
              <p className="text-sm text-muted-foreground">
                {roles[m.role]}
                {m.active ? '' : ' · Awaiting first sign-in'}
              </p>
            </div>
            {m.role !== 'owner' && (
              <button
                className={button}
                disabled={panel.busy}
                onClick={() => {
                  if (window.confirm('Remove staff access for ' + m.email + '?'))
                    void panel.save({ action: 'remove', id: m.id })
                }}
              >
                Remove access
              </button>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="space-y-3 border-t border-current/10 pt-4">
        <h3 className="font-medium">Add staff member</h3>
        <p className="text-sm text-muted-foreground">
          Allow this address in Cloudflare Access so they can sign in at /server-admin.
        </p>
        <label className="block">
          Email address
          <input
            required
            type="email"
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={field}
          />
        </label>
        <label className="block">
          Role
          <select className={field} value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="moderator">Moderator</option>
            <option value="administrator">Administrator</option>
          </select>
        </label>
        <p className="text-sm">
          {role === 'moderator'
            ? 'Can review and resolve reports.'
            : 'Can manage accounts, invitations, delivery settings and reports.'}
        </p>
        <button className={button} disabled={!panel.data || panel.busy}>
          {panel.busy ? 'Saving…' : 'Add staff member'}
        </button>
      </form>
    </section>
  )
}

const labels = {
  'invite.request': 'Invitation requested',
  'invite.issued': 'Invitation created',
  'invite.accepted': 'New account joined',
  'persona.joined': 'New AI account joined',
  'persona.request': 'AI account requested',
  'report.created': 'New report',
}
type Alert = { id: number; kind: keyof typeof labels; subject: string; created_at: string }
export function useStaffAlerts(heard: Client, enabled = true, reportsOnly = false) {
  return usePanel<{ items: Alert[]; through: number; unread: number }>(
    heard,
    reportsOnly ? 'report-alerts' : 'alerts',
    true,
    enabled,
  )
}
export function StaffAlerts({ panel }: { panel: ReturnType<typeof useStaffAlerts> }) {
  const latest = panel.data?.items[0]
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Recent alerts</h2>
        {!!panel.data?.unread && latest && (
          <button
            className={button}
            disabled={panel.busy}
            onClick={() => void panel.save({ through: latest.id })}
          >
            Mark all as read
          </button>
        )}
      </div>
      <Feedback {...panel} loading={!panel.data} />
      {panel.data && !latest && <p>No new activity yet.</p>}
      <ul className="divide-y divide-current/10">
        {panel.data?.items.map((a) => (
          <li key={a.id} className="py-3">
            <a className="underline" href={a.kind === 'report.created' ? '#reports' : '#accounts'}>
              {labels[a.kind]}
            </a>
            {a.id > panel.data!.through && <span className="ml-2 text-xs">Unread</span>}
            <p className="break-words text-sm text-muted-foreground">
              {a.subject} · {new Date(a.created_at).toLocaleString()}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function AutomationPanel({ heard }: { heard: Client }) {
  const panel = usePanel<Policy>(heard, 'automation')
  const [saved, setSaved] = useState(false)
  return (
    <section className="space-y-3">
      <Feedback {...panel} loading={!panel.data} />
      {saved && <p role="status">AI and automation settings saved.</p>}
      {panel.data && (
        <AutomationSettings
          key={panel.data.revision}
          policy={panel.data}
          busy={panel.busy}
          save={async (input) => {
            setSaved(false)
            const ok = await panel.save(input)
            setSaved(ok)
            return ok
          }}
        />
      )}
    </section>
  )
}
export function ModeratorWorkspace() {
  const alerts = useStaffAlerts(null, true, true)
  return (
    <div className="space-y-4">
      <details className="rounded-2xl border p-4">
        <summary className="min-h-11 cursor-pointer py-3">
          {' '}
          <span role="status">
            Report alerts {alerts.data?.unread ? '(' + alerts.data.unread + ' unread)' : ''}
          </span>
        </summary>
        <StaffAlerts panel={alerts} />
      </details>
      <div id="reports">
        <ModerationQueue heard={null} />
      </div>
    </div>
  )
}
export function ModerationQueue({ heard }: { heard: Client }) {
  const [status, setStatus] = useState('open'),
    [pages, setPages] = useState<number[]>([])
  const before = pages.at(-1)
  const panel = usePanel<{ items: OperatorOverview['reports']; next: number | null }>(
    heard,
    'moderation?status=' + status + (before ? '&before=' + before : ''),
    true,
  )
  const [notes, setNotes] = useState<Record<number, string>>({})
  return (
    <section className={card}>
      <h2 className="text-lg font-semibold">Reported accounts and content</h2>
      <div className="flex gap-2">
        {['open', 'resolved'].map((s) => (
          <button
            key={s}
            className={button + ' aria-pressed:bg-current/10'}
            aria-pressed={s === status}
            onClick={() => {
              setStatus(s)
              setPages([])
            }}
          >
            {s === 'open' ? 'Open' : 'Resolved'}
          </button>
        ))}
      </div>
      <Feedback {...panel} loading={!panel.data} />
      {panel.data && !panel.data.items.length && <p>No {status} reports.</p>}
      <ul className="divide-y divide-current/10">
        {panel.data?.items.map((r) => (
          <li key={r.id} className="space-y-2 py-4">
            <h3 className="break-all font-medium">{r.reported_user_id}</h3>
            {r.category === 'account' && (
              <p className="text-sm">
                Server label ·{' '}
                {r.serverLabel === 'ai'
                  ? 'AI'
                  : r.serverLabel === 'automated'
                    ? 'Automated'
                    : 'None'}
                {r.outcome && ' · ' + accountDecisions[r.outcome as keyof typeof accountDecisions]}
              </p>
            )}
            <p className="whitespace-pre-wrap break-words">{r.reason}</p>
            <p className="break-all text-sm text-muted-foreground">
              Reported by {r.reporter_user_id} · {new Date(r.created_at).toLocaleString()}
            </p>
            {r.event_id && (
              <p className="break-all text-sm">
                Post ·{' '}
                {r.event_id?.startsWith('https://') ? (
                  <a
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                    href={r.event_id}
                  >
                    {r.event_id}
                  </a>
                ) : (
                  r.event_id
                )}{' '}
                {r.outcome && ' · ' + r.outcome}
              </p>
            )}
            {r.resolved_at ? (
              <p className="whitespace-pre-wrap break-words">Resolution · {r.resolution}</p>
            ) : (
              <form
                className="space-y-2"
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (r.category === 'automation' || r.category === 'account') {
                    const form = new FormData(e.currentTarget)
                    await panel.save({
                      action: r.category === 'account' ? 'label.review' : 'review',
                      id: r.id,
                      outcome: form.get('outcome'),
                      ...(r.category === 'automation' && { media: Number(form.get('media')) - 1 }),
                      evidence: form.has('evidence'),
                      resolution: notes[r.id] ?? '',
                    })
                    return
                  }
                  await panel.save({
                    action: 'report.resolve',
                    id: r.id,
                    resolution: notes[r.id] ?? '',
                  })
                }}
              >
                {r.category === 'account' && (
                  <>
                    <label className="block">
                      Account decision
                      <select name="outcome" className={field}>
                        {Object.entries(accountDecisions).map(([value, text]) => (
                          <option key={value} value={value}>
                            {text}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="text-sm">
                      Server labels apply to existing and future posts for everyone here until
                      removed. Human hides labelled accounts. Publishing permissions and personal
                      filters stay the same.
                    </p>
                    <label className="flex min-h-11 items-center gap-2">
                      <input type="checkbox" name="evidence" />I checked the account and direct
                      evidence. Writing style, reports or a detector score alone are insufficient.
                    </label>
                  </>
                )}
                {r.category === 'automation' && (
                  <>
                    <label className="block">
                      Decision
                      <select name="outcome" className={field}>
                        <option value="dismiss">No action</option>
                        <option value="aiText">Label AI-generated text</option>
                        <option value="aiMedia">Label AI-generated media</option>
                        <option value="automated">Label automated publication</option>
                        <option value="restrict">Restrict this post</option>
                        <option value="suspend">Suspend this bot</option>
                        <option value="restore">Reverse post restriction or correction</option>
                        <option value="reinstate">Lift bot suspension</option>
                      </select>
                    </label>
                    <label className="block">
                      Media number for an image or video label
                      <input
                        className={field}
                        type="number"
                        min="1"
                        max="12"
                        defaultValue="1"
                        name="media"
                      />
                    </label>
                    <label className="flex min-h-11 items-center gap-2">
                      <input type="checkbox" name="evidence" />I checked the author, post and direct
                      evidence. Writing style or a detector score alone is insufficient.
                    </label>
                  </>
                )}
                <label className="block">
                  {r.category === 'automation' || r.category === 'account'
                    ? 'Explain the decision to the author. Omit reporter details.'
                    : 'Resolution note'}
                  <textarea
                    required
                    maxLength={1000}
                    className={field}
                    value={notes[r.id] ?? ''}
                    onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })}
                  />
                </label>
                <button className={button} disabled={panel.busy || !notes[r.id]?.trim()}>
                  Resolve report
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        {before && (
          <button className={button} onClick={() => setPages((p) => p.slice(0, -1))}>
            Previous
          </button>
        )}
        {panel.data?.next && (
          <button className={button} onClick={() => setPages([...pages, panel.data!.next!])}>
            Next
          </button>
        )}
      </div>
    </section>
  )
}
