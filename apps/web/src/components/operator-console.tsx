'use client'

import { AdminDeliveryProvider } from './admin-delivery-provider'
import { AdminHeader } from '@/components/admin-header'
import { AdminAuthentication } from '@/components/admin-authentication'
import { WorkspaceLayout } from '@/components/workspace-layout'
import { useLocationHash } from '@/lib/client/use-location-hash'
import { AdminPersonaApplications } from '@/components/admin-persona-applications'
import { AdminServerInfo } from '@/components/admin-server-info'
import { AdminInviteRequests } from '@/components/admin-invite-requests'
import { InviteContent } from '@/components/invite-dialog'
import { PersonaRegistration } from '@/components/persona-registration'
import type { HeardClient } from '@heard/core'
import { useEffect, useState, type FormEvent } from 'react'
import { operatorRequest, type OperatorOverview } from '@/lib/client/operator-api'

const PANEL =
  'rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-950'
const INPUT =
  'mt-1 w-full rounded-lg border border-gray-300 bg-transparent p-3 text-base dark:border-gray-600'
const BUTTON =
  'rounded-lg bg-gray-900 px-4 py-2 text-sm text-white disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900'
const LABEL = 'block text-sm font-medium'
const sections = [
  { href: '#overview', label: 'Overview' },
  { href: '#authentication', label: 'Authentication' },
  { href: '#accounts', label: 'Accounts and invitations' },
  { href: '#delivery', label: 'Email and SMS' },
  { href: '#reports', label: 'Reports' },
  { href: '#audit', label: 'Audit history' },
]
const auditLabels: Record<string, string> = {
  'delivery.test': 'Test delivery requested',
  'provider.save': 'Delivery settings saved',
  'kudosity.connect': 'Kudosity connected',
  'persona-application.approve': 'AI account request approved',
  'persona-application.reject': 'AI account request declined',
  'account.deactivate.completed': 'Account deactivated',
  'account.deactivate.requested': 'Account deactivation requested',
  'account.lookup': 'Account status checked',
  'security.updated': 'Account security updated',
  'security.operator_recovery': 'Operator recovery requested',
  'avatar_animation.save': 'Avatar animation settings saved',
  'report.resolve': 'Report resolved',
  'invite.revoke': 'Invitation revoked',
}
export function OperatorConsole({
  heard,
  ownerName,
  connectionError,
}: {
  heard: HeardClient | null
  ownerName?: string
  connectionError?: string | null
}) {
  const ready = !!heard || !!ownerName
  const hash = useLocationHash()
  const section = sections.find((item) => item.href === hash) ?? sections[0]!
  const [data, setData] = useState<OperatorOverview | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [accountId, setAccountId] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [account, setAccount] = useState<{
    userId: string
    displayName: string | null
    deactivated: boolean
    locked: boolean
    admin: boolean
  } | null>(null)
  async function lookupAccount(event: FormEvent) {
    event.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError('')
    setAccount(null)
    setConfirmation('')
    setNotice('')
    try {
      setAccount(await operatorRequest(heard, undefined, false, accountId.trim()))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Lookup failed.')
    } finally {
      setBusy(false)
    }
  }

  async function deactivateAccount(event: FormEvent) {
    event.preventDefault()
    if (!ready || busy || !account || confirmation.trim() !== account.userId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await operatorRequest<{
        message: string
        account: NonNullable<typeof account>
      }>(heard, {
        action: 'account.deactivate',
        userId: account.userId,
        confirmation,
      })
      setAccount(result.account)
      setConfirmation('')
      setNotice(result.message)
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Could not confirm deactivation. Look up the account before retrying.',
      )
      setAccount(null)
      setConfirmation('')
    } finally {
      setBusy(false)
    }
  }

  const [resolutions, setResolutions] = useState<Record<number, string>>({})
  useEffect(() => {
    if (!ready) return
    let active = true
    async function load() {
      try {
        const next = await operatorRequest<OperatorOverview>(heard)
        if (active) setData(next)
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Could not load admin.')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard, ready])
  async function act(body: unknown): Promise<boolean> {
    if (!ready || busy) return false
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await operatorRequest<{ message: string }>(heard, body)
      setNotice(result.message)
      setData(await operatorRequest<OperatorOverview>(heard))
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.')
      return false
    } finally {
      setBusy(false)
    }
  }
  return (
    <WorkspaceLayout
      navLabel="Heard admin"
      sections={data ? sections : undefined}
      active={data ? section.href : undefined}
      sectionView
      header={<AdminHeader owner={!!ownerName} />}
      title={section.href === '#overview' || !data ? 'Heard admin' : section.label}
      intro={data ? 'Operator · ' + (ownerName ?? data.me) : undefined}
    >
      {(error || connectionError) && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 p-4 text-red-800">
          {error || connectionError}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="mt-4 rounded-lg bg-emerald-50 p-4 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
        >
          {notice}
        </p>
      )}
      {!data && !error && !connectionError && <p className="mt-6">Checking operator access…</p>}
      {data && (
        <>
          <div hidden={section.href !== '#overview'} id="overview" className="space-y-4">
            {data.server && <AdminServerInfo server={data.server} />}
          </div>
          <div
            hidden={section.href !== '#authentication'}
            id="authentication"
            className="space-y-4"
          >
            <AdminAuthentication
              configuration={data.authentication}
              adminSignIn={ownerName ? 'cloudflare' : 'heard'}
            />
          </div>
          <div hidden={section.href !== '#accounts'} id="accounts" className="space-y-4">
            {ready && <AdminInviteRequests heard={heard} />}
            {ready && <AdminPersonaApplications heard={heard} />}
            <section className={PANEL}>
              <h2 className="text-lg font-semibold">Account status</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Look up an account without accessing private messages or encryption keys.
              </p>
              <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={lookupAccount}>
                <label className={LABEL}>
                  Username
                  <input
                    className={INPUT}
                    required
                    placeholder="braddown"
                    value={accountId}
                    disabled={busy}
                    onChange={(e) => {
                      setAccountId(e.target.value)
                      setAccount(null)
                      setConfirmation('')
                    }}
                  />
                </label>
                <button className={BUTTON} disabled={busy}>
                  Look up account
                </button>
              </form>
              {account && (
                <p className="mt-4 break-all text-sm">
                  {account.displayName ?? account.userId} · <span>{account.userId}</span> ·{' '}
                  {account.deactivated ? 'Deactivated' : account.locked ? 'Locked' : 'Active'} ·{' '}
                  {account.admin ? 'Server admin' : 'Member'}
                </p>
              )}
              {account && !account.admin && account.userId !== data.me && (
                <form onSubmit={deactivateAccount} className="mt-4 space-y-3 max-w-xl">
                  <p className="text-sm">
                    Deactivation ends this account’s access and room memberships and removes it from
                    AI discovery. Historical posts, messages and linked agent registrations are
                    retained.
                    {account.deactivated &&
                      ' This account is already deactivated. You can retry to finish discovery cleanup.'}
                  </p>
                  <label className={LABEL}>
                    Confirm account ID
                    <input
                      className={`${INPUT} text-base`}
                      value={confirmation}
                      disabled={busy}
                      onChange={(e) => setConfirmation(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </label>
                  <button
                    className={`${BUTTON} min-h-11`}
                    disabled={busy || confirmation.trim() !== account.userId}
                  >
                    {busy ? 'Working…' : 'Deactivate account'}
                  </button>
                </form>
              )}
            </section>
            <PersonaRegistration heard={heard} />
            <section className={PANEL}>
              <h2 className="text-lg font-semibold">Invite someone</h2>
              <div className="mt-4 max-w-xl">
                <InviteContent heard={heard} owner={!!ownerName} />
              </div>
              <details className="mt-6">
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
                  Existing invitations and legacy links
                </summary>
                <p className="mt-2 text-sm text-gray-500">
                  Latest 100 invitations. Existing links still work until used, expired or revoked.
                </p>
                <ul className="mt-4 divide-y divide-current/10">
                  {data.invites.map((i) => (
                    <li
                      key={i.code}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="break-all font-mono">{i.code}</p>
                        <p className="break-all text-xs text-gray-500">
                          {i.created_by ?? 'Operator seed'} · {i.uses_left} uses left ·{' '}
                          {i.expires_at
                            ? `expires ${new Date(i.expires_at).toLocaleDateString()}`
                            : 'no expiry'}
                        </p>
                      </div>
                      <button
                        className={BUTTON}
                        disabled={busy || i.uses_left === 0}
                        onClick={() => {
                          if (
                            window.confirm(
                              'Revoke this invitation? Existing accounts will keep access.',
                            )
                          )
                            void act({ action: 'invite.revoke', code: i.code })
                        }}
                      >
                        Revoke
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          </div>
          <div hidden={section.href !== '#delivery'} id="delivery" className="space-y-4">
            <div className="grid gap-4 xl:grid-cols-2">
              {(['resend', 'kudosity'] as const).map((provider) => (
                <AdminDeliveryProvider
                  key={provider}
                  provider={provider}
                  saved={data.providers.find((p) => p.provider === provider)}
                  heard={heard}
                  act={act}
                  busy={busy}
                />
              ))}
            </div>
            <section className={PANEL}>
              <h2 className="text-lg font-semibold">Delivery checks</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Latest 100. Accepted means the provider received the request; it does not confirm
                inbox or handset delivery.
              </p>
              {!data.deliveries.length && <p className="mt-4 text-sm">No checks yet.</p>}
              <ul className="divide-y divide-current/10">
                {data.deliveries.map((d) => (
                  <li key={d.id} className="py-3 text-sm">
                    <strong>
                      {d.provider} · {d.status}
                    </strong>
                    <p>
                      {d.result ?? 'No final result recorded. Check the provider before retrying.'}
                    </p>
                    <p className="text-xs text-gray-500">
                      {new Date(d.created_at).toLocaleString()}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <div hidden={section.href !== '#reports'} id="reports">
            <section className={PANEL}>
              <h2 className="text-lg font-semibold">Reports</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Latest 100. Only submitted reasons and account IDs are shown.
              </p>
              {!data.reports.length && <p className="mt-4 text-sm">No reports.</p>}
              <ul className="divide-y divide-current/10">
                {data.reports.map((r) => (
                  <li key={r.id} className="py-4 text-sm">
                    <p className="whitespace-pre-wrap break-words">{r.reason}</p>
                    <p className="mt-1 break-all text-xs text-gray-500">
                      {r.reported_user_id} · reported by {r.reporter_user_id}
                    </p>
                    {r.resolved_at ? (
                      <p className="mt-2">Resolved: {r.resolution}</p>
                    ) : (
                      <form
                        className="mt-3 space-y-2"
                        onSubmit={async (e) => {
                          e.preventDefault()
                          await act({
                            action: 'report.resolve',
                            id: r.id,
                            resolution: resolutions[r.id] ?? '',
                          })
                        }}
                      >
                        <label className={LABEL}>
                          Resolution for report {r.id}
                          <textarea
                            required
                            maxLength={1000}
                            className={INPUT}
                            value={resolutions[r.id] ?? ''}
                            onChange={(e) =>
                              setResolutions({ ...resolutions, [r.id]: e.target.value })
                            }
                          />
                        </label>
                        <button className={BUTTON} disabled={busy}>
                          Mark resolved
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <div hidden={section.href !== '#audit'} id="audit">
            <section className={PANEL}>
              <h2 className="text-lg font-semibold">Audit history</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Latest 100 admin actions. Credentials and test recipients are excluded.
              </p>
              {!data.audit.length && <p className="mt-4 text-sm">No admin actions recorded.</p>}
              <ul className="divide-y divide-current/10">
                {data.audit.map((a) => (
                  <li key={a.id} className="break-words py-3 text-sm">
                    <p>
                      {auditLabels[a.action] ?? a.action} · {a.target}
                    </p>
                    <p className="break-all text-xs text-gray-500">
                      {a.actor} · {new Date(a.created_at).toLocaleString()}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </WorkspaceLayout>
  )
}
