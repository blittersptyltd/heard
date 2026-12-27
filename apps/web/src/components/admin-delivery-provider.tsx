'use client'

import { useEffect, useState, type FormEvent } from 'react'
import type { HeardClient } from '@heard/core'
import { operatorRequest, type OperatorOverview } from '@/lib/client/operator-api'
import {
  deliveryProviders,
  isEmailProvider,
  providerNames,
  regions,
  type Channel,
} from '@/lib/delivery-providers'
import { PrimaryButton, SecondaryButton } from './auth-form'

type Saved = OperatorOverview['providers'][number]
type Provider = Saved['provider']
type Act = (body: unknown) => Promise<boolean>
export function DeliveryChannel({
  channel,
  providers,
  act,
  busy,
  heard,
}: {
  channel: Channel
  providers: Saved[]
  act: Act
  busy: boolean
  heard: HeardClient | null
}) {
  const options = deliveryProviders[channel]
  const current = providers.find((p) => p.enabled && options.some((id) => id === p.provider))
  const [selection, select] = useState<Provider>()
  const provider =
    selection ??
    current?.provider ??
    providers.find((p) => options.some((id) => id === p.provider))?.provider ??
    options[0]
  const label = channel === 'email' ? 'Email' : 'SMS'
  return (
    <section
      className="min-w-0 self-start rounded-2xl border border-current/15 p-5"
      aria-label={label + ' delivery'}
    >
      <h2 className="text-lg font-semibold">{label}</h2>
      <label className="mt-4 block text-sm">
        {label} provider
        <select
          className={inputStyle}
          value={provider}
          disabled={busy}
          onChange={(event) => select(event.target.value as Provider)}
        >
          {options.map((id) => (
            <option key={id} value={id}>
              {providerNames[id]}
              {id === current?.provider
                ? ' (active)'
                : id === options[0]
                  ? ' (recommended)'
                  : providers.some((p) => p.provider === id)
                    ? ' (saved)'
                    : ''}
            </option>
          ))}
        </select>
      </label>
      {current && current.provider !== provider && (
        <p className="mt-2 text-sm">
          Enabling {providerNames[provider]} will pause {providerNames[current.provider]}. Its
          settings will be kept.
        </p>
      )}
      <AdminDeliveryProvider
        key={provider}
        provider={provider}
        saved={providers.find((p) => p.provider === provider)}
        act={act}
        busy={busy}
        heard={heard}
      />
    </section>
  )
}

export function AdminDeliveryProvider({
  provider,
  saved,
  act,
  busy,
  heard,
}: {
  provider: Provider
  saved?: Saved
  act: Act
  busy: boolean
  heard: HeardClient | null
}) {
  const [view, setView] = useState<'summary' | 'settings' | 'replace' | 'test'>('summary')
  const email = isEmailProvider(provider)
  const editing = !saved || view === 'settings' || view === 'replace'
  const connectSms = provider === 'kudosity' && (!saved || view === 'replace')
  return (
    <section className="mt-4 min-w-0" aria-label={providerNames[provider]}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{providerNames[provider]}</h3>
        <span
          title={saved ? 'Provider credentials are saved in Heard.' : undefined}
          className={`rounded-full px-2.5 py-1 text-xs font-medium ${saved ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200'}`}
        >
          {saved ? (saved.enabled ? 'Enabled' : 'Saved') : 'Not set up'}
        </span>
      </div>
      {saved && !editing && (
        <dl className="my-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Account label</dt>
          <dd className="break-words">{saved.account_label || 'Unlabelled'}</dd>
          <dt className="text-muted-foreground">{email ? 'Sender email' : 'SMS sender'}</dt>
          <dd className="break-all">{saved.sender || 'Default shared sender'}</dd>
          <dt className="text-muted-foreground">Delivery</dt>
          <dd>{saved.enabled ? 'Enabled' : 'Disabled'}</dd>
        </dl>
      )}
      {editing ? (
        connectSms ? (
          <SmsConnectionForm
            key={saved ? 'replace' : 'connect'}
            replacing={!!saved}
            act={act}
            busy={busy}
            onSave={() => setView('settings')}
            onCancel={() => setView('settings')}
          />
        ) : (
          <SenderForm
            key={provider + (saved?.updated_at ?? '')}
            provider={provider}
            saved={saved}
            heard={heard}
            busy={busy}
            act={act}
            onSave={() => setView('summary')}
            onReplace={() => setView('replace')}
            onCancel={() => setView('summary')}
          />
        )
      ) : view === 'test' ? (
        <form
          className="space-y-3 border-t border-current/10 pt-4"
          onSubmit={async (e) => {
            e.preventDefault()
            const recipient = new FormData(e.currentTarget).get('recipient')
            if (await act({ action: 'delivery.test', provider, recipient })) setView('summary')
          }}
        >
          <label className="block text-sm">
            Test {email ? 'email' : 'SMS'} recipient
            <input
              name="recipient"
              type={email ? 'email' : 'tel'}
              required
              className={inputStyle}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            Five checks per hour.{!email && ' SMS charges may apply.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton disabled={busy || !saved.enabled}>
              Send test {email ? 'email' : 'SMS'}
            </PrimaryButton>
            <SecondaryButton disabled={busy} onClick={() => setView('summary')}>
              Cancel
            </SecondaryButton>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton disabled={busy} onClick={() => setView('settings')}>
            Manage connection
          </SecondaryButton>
          {saved.enabled && (
            <SecondaryButton disabled={busy} onClick={() => setView('test')}>
              Test {email ? 'email' : 'SMS'}
            </SecondaryButton>
          )}
        </div>
      )}
    </section>
  )
}
const inputStyle =
  'mt-1 block min-h-11 w-full rounded-lg border border-current/20 bg-transparent px-3 py-2 text-base'

function AccountLabel({ initial = '' }: { initial?: string }) {
  return (
    <label className="block text-sm">
      Account label (optional)
      <input
        name="accountLabel"
        defaultValue={initial}
        maxLength={100}
        className={inputStyle}
        placeholder="Team or account name"
      />
    </label>
  )
}

function SenderForm({
  provider,
  saved,
  heard,
  busy,
  act,
  onSave,
  onCancel,
  onReplace,
}: {
  provider: Provider
  saved?: Saved
  heard: HeardClient | null
  busy: boolean
  act: Act
  onSave: () => void
  onCancel: () => void
  onReplace: () => void
}) {
  const email = isEmailProvider(provider)
  const [replace, setReplace] = useState(false)
  const [senders, setSenders] = useState<string[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (provider !== 'kudosity') return
    let active = true
    operatorRequest<{ senders: string[] }>(heard, undefined, false, undefined, true)
      .then((result) => {
        if (active) setSenders(result.senders)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [heard, provider, reload])
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    if (
      await act({
        action: 'provider.save',
        provider,
        sender: form.get('sender'),
        enabled: form.has('enabled'),
        accountLabel: form.get('accountLabel'),
        ...(form.has('smtpHost')
          ? {
              smtp: {
                host: form.get('smtpHost'),
                port: Number(form.get('smtpPort')),
                security: form.get('smtpSecurity'),
                ...(form.has('smtpUser')
                  ? { auth: { user: form.get('smtpUser'), pass: form.get('smtpPassword') } }
                  : {}),
              },
            }
          : {}),
        ...(form.has('apiKey') ? { apiKey: form.get('apiKey') } : {}),
        ...(form.has('identifier') ? { identifier: form.get('identifier') } : {}),
        ...(form.has('region') ? { region: form.get('region') } : {}),
      })
    )
      onSave()
  }
  return (
    <form className="mt-5 space-y-4" onSubmit={save}>
      <AccountLabel initial={saved?.account_label ?? ''} />
      {provider !== 'kudosity' ? (
        <>
          <label className="block text-sm">
            {email ? 'Sender email' : 'SMS sender'}
            <input
              name="sender"
              type={email ? 'email' : 'text'}
              required
              defaultValue={saved?.sender}
              className={inputStyle}
              placeholder={email ? 'hello@example.org' : 'Number or sender ID'}
            />
          </label>
          {saved && provider !== 'resend' && (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => setReplace(e.target.checked)}
              />
              {provider === 'smtp' ? 'Replace SMTP settings' : 'Replace credentials'}
            </label>
          )}
          {(!saved || replace || provider === 'resend') && (
            <CredentialFields provider={provider} optional={!!saved && provider === 'resend'} />
          )}
        </>
      ) : (
        <>
          {senders ? (
            <label className="block text-sm">
              SMS sender
              <select name="sender" defaultValue={saved?.sender || ''} className={inputStyle}>
                <option value="">Default shared sender</option>
                {saved?.sender && !senders.includes(saved.sender) && (
                  <option value={saved.sender} disabled>
                    {saved.sender} (unavailable)
                  </option>
                )}
                {senders.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          ) : (
            <p role={failed ? 'alert' : 'status'} className="text-sm">
              {failed ? 'Could not load senders.' : 'Loading senders…'}
            </p>
          )}
          <div className="flex flex-wrap gap-x-4">
            <button
              type="button"
              className="min-h-11 text-sm underline"
              disabled={busy}
              onClick={() => {
                setFailed(false)
                setSenders(null)
                setReload((n) => n + 1)
              }}
            >
              Refresh senders
            </button>
            <button
              type="button"
              className="min-h-11 text-sm underline"
              disabled={busy}
              onClick={onReplace}
            >
              Replace credentials
            </button>
          </div>
        </>
      )}
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="enabled" defaultChecked={saved?.enabled ?? false} />
        Enable {email ? 'email' : 'SMS'}
      </label>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton disabled={busy || (provider === 'kudosity' && !senders)}>
          Save {email ? 'email' : 'SMS'} settings
        </PrimaryButton>
        {saved && (
          <SecondaryButton disabled={busy} onClick={onCancel}>
            Cancel
          </SecondaryButton>
        )}
      </div>
    </form>
  )
}

function SmsConnectionForm({
  replacing,
  busy,
  act,
  onSave,
  onCancel,
}: {
  replacing: boolean
  busy: boolean
  act: Act
  onSave: () => void
  onCancel: () => void
}) {
  return (
    <form
      className="mt-5 space-y-4"
      onSubmit={async (e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        if (
          await act({
            action: 'kudosity.connect',
            accountLabel: form.get('accountLabel'),
            apiKey: form.get('apiKey'),
            apiSecret: form.get('apiSecret'),
          })
        )
          onSave()
      }}
    >
      {replacing && (
        <p className="text-sm">Replacing the connection pauses SMS until you save a sender.</p>
      )}
      <AccountLabel />
      <label className="block text-sm">
        Kudosity API key
        <input
          name="apiKey"
          required
          type="password"
          autoComplete="new-password"
          className={inputStyle}
        />
      </label>
      <label className="block text-sm">
        Kudosity API secret
        <input
          name="apiSecret"
          required
          type="password"
          autoComplete="new-password"
          className={inputStyle}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton disabled={busy}>
          {replacing ? 'Replace connection' : 'Connect Kudosity'}
        </PrimaryButton>
        {replacing && (
          <SecondaryButton disabled={busy} onClick={onCancel}>
            Cancel
          </SecondaryButton>
        )}
      </div>
    </form>
  )
}

function CredentialFields({ provider, optional }: { provider: Provider; optional: boolean }) {
  if (provider === 'smtp') return <SmtpFields />
  const relay = provider.endsWith('-relay')
  const identifier = relay
    ? 'HTTPS relay URL'
    : provider === 'mailgun'
      ? 'Sending domain'
      : provider === 'sinch'
        ? 'Service plan ID'
        : provider === 'twilio'
          ? 'Account SID'
          : null
  const key = relay
    ? 'Relay bearer token'
    : provider === 'twilio'
      ? 'Twilio auth token'
      : provider === 'sinch'
        ? 'Sinch API token'
        : providerNames[provider] + ' API key'
  return (
    <>
      {relay && (
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer underline">
            How to connect another provider
          </summary>
          <p>
            Use a trusted public HTTPS endpoint that forwards messages to your provider. It receives
            recipients and private message contents, including security codes.
          </p>
          <p className="mt-2">
            Heard sends a JSON POST with channel, from, to and text
            {isEmailProvider(provider) ? ', plus subject and optional html and replyTo' : ''}.
            Authenticate the bearer token, deduplicate by Idempotency-Key and return a 2xx JSON
            response with a nonempty string id when accepted.
          </p>
        </details>
      )}
      {identifier && (
        <label className="block text-sm">
          {identifier}
          <input
            className={inputStyle}
            name="identifier"
            type={relay ? 'url' : 'text'}
            autoComplete="off"
            required
            maxLength={1024}
          />
        </label>
      )}
      {regions[provider] && (
        <label className="block text-sm">
          API region
          <select name="region" className={inputStyle} required defaultValue="">
            <option value="" disabled>
              Select your account region
            </option>
            {regions[provider].map((r) => (
              <option key={r} value={r}>
                {r.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block text-sm">
        {key}
        <input
          name="apiKey"
          type="password"
          autoComplete="new-password"
          required={!optional}
          minLength={16}
          maxLength={512}
          className={inputStyle}
          placeholder={optional ? 'Leave blank to keep the saved key' : undefined}
        />
      </label>
    </>
  )
}

function SmtpFields() {
  const [port, setPort] = useState('587')
  const [security, setSecurity] = useState('starttls')
  const [login, setLogin] = useState(true)
  return (
    <fieldset className="min-w-0 space-y-4">
      <legend className="sr-only">SMTP connection</legend>
      <label className="block text-sm">
        SMTP hostname
        <input
          className={inputStyle}
          name="smtpHost"
          placeholder="mail.example.org"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={253}
          required
        />
      </label>
      <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
        <label className="min-w-0 text-sm">
          Security
          <select
            className={inputStyle}
            name="smtpSecurity"
            value={security}
            onChange={(e) => {
              const next = e.target.value
              setSecurity(next)
              if (port === '587' || port === '465') setPort(next === 'tls' ? '465' : '587')
            }}
          >
            <option value="starttls">STARTTLS</option>
            <option value="tls">Direct TLS</option>
          </select>
        </label>
        <label className="min-w-0 text-sm">
          Port
          <input
            className={inputStyle}
            type="number"
            inputMode="numeric"
            min={1}
            max={65535}
            name="smtpPort"
            value={port}
            required
            onChange={(e) => {
              const next = e.target.value
              setPort(next)
              if (next === '465') setSecurity('tls')
              if (next === '587') setSecurity('starttls')
            }}
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        Use the hostname on your mail server’s TLS certificate.
      </p>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={login} onChange={(e) => setLogin(e.target.checked)} />
        Mail server requires a login
      </label>
      {login && (
        <>
          <label className="block text-sm">
            SMTP username
            <input
              className={inputStyle}
              name="smtpUser"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={320}
            />
          </label>
          <label className="block text-sm">
            SMTP password or app password
            <input
              className={inputStyle}
              name="smtpPassword"
              type="password"
              autoComplete="new-password"
              maxLength={1024}
              required
            />
          </label>
        </>
      )}
    </fieldset>
  )
}
