'use client'

import Link from 'next/link'
import { AdminAuthentication, openIdLabels } from '@/components/admin-authentication'
import { WorkspaceLayout } from '@/components/workspace-layout'
import { useLocationHash } from '@/lib/client/use-location-hash'
import { AdminPersonaApplications } from '@/components/admin-persona-applications'
import { AdminServerInfo } from '@/components/admin-server-info'
import { AdminInviteRequests } from '@/components/admin-invite-requests'
import { InviteContent } from '@/components/invite-dialog'
import { PersonaRegistration } from '@/components/persona-registration'
import type { HeardClient } from '@heard/core'
import { useEffect, useState, type FormEvent } from 'react'
import { useHeard } from '@/lib/client/use-heard'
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
type Act = (body: unknown) => Promise<boolean>

function ProviderForm({
  provider,
  saved,
  act,
  busy,
}: {
  provider: 'resend' | 'kudosity'
  saved: OperatorOverview['providers'][number] | undefined
  act: Act
  busy: boolean
}) {
  const [sender, setSender] = useState(saved?.sender ?? '')
  const [key, setKey] = useState('')
  const [enabled, setEnabled] = useState(saved?.enabled ?? false)
  const [recipient, setRecipient] = useState('')
  const email = provider === 'resend'
  async function save(event: FormEvent) {
    event.preventDefault()
    if (await act({ action: 'provider.save', provider, sender, apiKey: key, enabled })) setKey('')
  }
  return (
    <section className={PANEL} aria-label={email ? 'Resend email' : 'Kudosity SMS'}>
      <h2 className="text-lg font-semibold">{email ? 'Email · Resend' : 'SMS · Kudosity'}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {saved ? (saved.enabled ? 'Enabled' : 'Disabled') : 'Not configured'}
      </p>
      <form onSubmit={save} className="mt-5 space-y-4">
        <label className={LABEL}>
          {email ? 'Sender email' : 'SMS sender'}
          <input
            required
            type={email ? 'email' : 'text'}
            className={INPUT}
            value={sender}
            onChange={(e) => setSender(e.target.value)}
          />
        </label>
        <label className={LABEL}>
          {email ? 'Resend API key' : 'Kudosity API key'}
          <input
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            className={INPUT}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={saved ? '•••••••• · leave blank to keep' : 'Enter API key'}
            required={!saved}
          />
        </label>
        <p className="text-xs text-gray-500">
          {email
            ? 'Use an address on your verified Resend domain.'
            : 'Saved credentials are used for sending.'}{' '}
          Saved keys cannot be viewed.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Enable {email ? 'email' : 'SMS'}
        </label>
        <button className={BUTTON} disabled={busy}>
          Save {email ? 'email' : 'SMS'} settings
        </button>
      </form>
      <form
        className="mt-6 space-y-3 border-t border-gray-200 pt-4 dark:border-gray-700"
        onSubmit={async (event) => {
          event.preventDefault()
          await act({ action: 'delivery.test', provider, recipient })
        }}
      >
        <label className={LABEL}>
          {email ? 'Test email recipient' : 'Test SMS recipient'}
          <input
            type={email ? 'email' : 'tel'}
            required
            className={INPUT}
            placeholder={email ? 'you@example.com' : '+61412345678'}
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
          />
        </label>
        <p className="text-xs text-gray-500">
          Sends one fixed test message using saved settings. Five checks per hour. SMS charges may
          apply.
        </p>
        <button className={BUTTON} disabled={busy || !saved?.enabled}>
          Send test {email ? 'email' : 'SMS'}
        </button>
      </form>
    </section>
  )
}

function SmsForm({
  heard,
  saved,
  act,
  busy,
}: {
  heard: HeardClient
  saved: OperatorOverview['providers'][number] | undefined
  act: Act
  busy: boolean
}) {
  const [apiKey, setApiKey] = useState('')
  const [apiSecret, setApiSecret] = useState('')
  const [senders, setSenders] = useState<string[] | null>(null)
  const [sender, setSender] = useState(saved?.sender ?? '')
  const [enabled, setEnabled] = useState(saved?.enabled ?? false)
  const [recipient, setRecipient] = useState('')
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (!saved) return
    let active = true
    async function load() {
      setSenders(null)
      setError('')
      try {
        const result = await operatorRequest<{ senders: string[] }>(
          heard,
          undefined,
          false,
          undefined,
          true,
        )
        if (active) {
          setSenders(result.senders)
          setSender(saved!.sender)
          setEnabled(saved!.enabled)
        }
      } catch {
        if (active) setError('Could not load senders. Check your credentials or try again.')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard, saved, reload])
  return (
    <section className={PANEL} aria-label="Kudosity SMS">
      <h2 className="text-lg font-semibold">SMS · Kudosity</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {saved
          ? saved.enabled
            ? 'Enabled'
            : 'Connected · SMS disabled'
          : 'Connect your account, then choose a sender.'}
      </p>
      <form
        className="mt-5 space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (await act({ action: 'kudosity.connect', apiKey, apiSecret })) {
            setApiKey('')
            setApiSecret('')
          }
        }}
      >
        <label className={LABEL}>
          Kudosity API key
          <input
            className={INPUT}
            type="password"
            autoComplete="new-password"
            required
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={saved ? 'Enter a replacement key' : 'Enter API key'}
          />
        </label>
        <label className={LABEL}>
          Kudosity API secret
          <input
            className={INPUT}
            type="password"
            autoComplete="new-password"
            required
            value={apiSecret}
            onChange={(e) => setApiSecret(e.target.value)}
            placeholder={saved ? 'Enter a replacement secret' : 'Enter API secret'}
          />
        </label>
        <p className="text-xs text-gray-500">
          {saved
            ? 'Credentials are saved securely. Reconnecting replaces both and disables SMS until you save a sender.'
            : 'Your key and secret are stored securely and cannot be viewed after saving.'}
        </p>
        <button className={BUTTON} disabled={busy}>
          Connect Kudosity
        </button>
      </form>
      {saved && (
        <>
          {error && (
            <p role="alert" className="mt-4 text-sm text-red-600">
              {error}
            </p>
          )}
          <button
            className="mt-4 text-sm underline"
            type="button"
            disabled={busy}
            onClick={() => setReload((n) => n + 1)}
          >
            Refresh senders
          </button>
          {senders === null && !error && <p className="mt-4 text-sm">Loading senders…</p>}
          {senders !== null && (
            <form
              className="mt-4 space-y-4"
              onSubmit={async (event) => {
                event.preventDefault()
                await act({ action: 'provider.save', provider: 'kudosity', sender, enabled })
              }}
            >
              <label className={LABEL}>
                SMS sender
                <select
                  className={INPUT}
                  value={sender}
                  onChange={(e) => setSender(e.target.value)}
                >
                  <option value="">Default shared sender</option>
                  {senders.map((number) => (
                    <option key={number} value={number}>
                      {number}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-xs text-gray-500">
                Numbers listed belong to your account. The default shared sender is chosen by
                Kudosity for the destination country.
              </p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                Enable SMS
              </label>
              <button className={BUTTON} disabled={busy}>
                Save SMS settings
              </button>
            </form>
          )}
          <form
            className="mt-6 space-y-3 border-t border-gray-200 pt-4"
            onSubmit={async (event) => {
              event.preventDefault()
              await act({ action: 'delivery.test', provider: 'kudosity', recipient })
            }}
          >
            <label className={LABEL}>
              Test SMS recipient
              <input
                className={INPUT}
                type="tel"
                required
                placeholder="+61412345678"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
              />
            </label>
            <p className="text-xs text-gray-500">
              Sends one fixed test message using saved settings. Five checks per hour. SMS charges
              may apply.
            </p>
            <button className={BUTTON} disabled={busy || !saved.enabled}>
              Send test SMS
            </button>
          </form>
        </>
      )}
    </section>
  )
}

export default function OperatorPage() {
  const hash = useLocationHash()
  const section = sections.find((item) => item.href === hash) ?? sections[0]!
  const { heard, error: connectionError } = useHeard()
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
    if (!heard || busy) return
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
    if (!heard || busy || !account || confirmation.trim() !== account.userId) return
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
    if (!heard) return
    let active = true
    async function load() {
      try {
        const next = await operatorRequest<OperatorOverview>(heard!)
        if (active) setData(next)
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Could not load admin.')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard])
  async function act(body: unknown): Promise<boolean> {
    if (!heard || busy) return false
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
      header={
        <div className="mx-auto max-w-7xl pt-3">
          <Link
            href="/home"
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline"
          >
            ← Home
          </Link>
        </div>
      }
      title={section.href === '#overview' || !data ? 'Heard admin' : section.label}
      intro={data ? 'Operator · ' + data.me : undefined}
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
            <div className={PANEL}>
              <h2 className="text-lg font-semibold">Sign-in methods</h2>
              <p className="mt-1 text-sm">
                OpenID Connect ·{' '}
                {data.authentication
                  ? openIdLabels[data.authentication.status]
                  : 'Status unavailable'}
              </p>
              <a
                className="inline-flex min-h-11 items-center text-sm underline"
                href="#authentication"
              >
                View authentication settings
              </a>
            </div>
          </div>
          <div
            hidden={section.href !== '#authentication'}
            id="authentication"
            className="space-y-4"
          >
            <AdminAuthentication configuration={data.authentication} />
          </div>
          <div hidden={section.href !== '#accounts'} id="accounts" className="space-y-4">
            {heard && <AdminInviteRequests heard={heard} />}
            {heard && <AdminPersonaApplications heard={heard} />}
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
            <PersonaRegistration heard={heard!} />
            <section className={PANEL}>
              <h2 className="text-lg font-semibold">Invite someone</h2>
              <div className="mt-4 max-w-xl">
                <InviteContent heard={heard} />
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
              <ProviderForm
                provider="resend"
                saved={data.providers.find((p) => p.provider === 'resend')}
                act={act}
                busy={busy}
              />
              {heard && (
                <SmsForm
                  heard={heard}
                  saved={data.providers.find((p) => p.provider === 'kudosity')}
                  act={act}
                  busy={busy}
                />
              )}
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
