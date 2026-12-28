'use client'
import { useEffect, useState } from 'react'
import { serverVersion } from '@/lib/server-version'
const phases = {
  idle: 'You’re up to date.',
  building: 'Preparing the web update…',
  switching: 'Restarting the web app…',
  verified: 'Update installed and verified.',
  failed: 'Update failed. Check the runner log before retrying.',
  unavailable: 'Couldn’t verify the release feed. Try again later.',
  recovered: 'The previous version was restored.',
  blocked: 'Update paused. The operator needs to check the installation.',
}
type Offer = { version: string; digest: string; summary: string; expires: string }
export type UpdateState = {
  now: number
  installed: string
  heartbeat: string | null
  request: { action: 'check' | 'update' } | null
  report: {
    channel: 'stable' | 'preview'
    phase: keyof typeof phases
    checked: string | null
    installed: string
    offer: Offer | null
  } | null
}
const button =
  'min-h-11 rounded-full border border-gray-300 px-4 text-sm disabled:opacity-50 dark:border-gray-600'
export function UpdateCard({
  data,
  busy,
  error,
  onRequest,
}: {
  data?: UpdateState
  busy: boolean
  error: string
  onRequest: (offer?: Offer) => void
}) {
  const report = data?.report
  const online = !!data?.heartbeat && Date.parse(data.heartbeat) > data.now - 120000
  const compatible = online && report?.installed === data?.installed
  const offer = report?.offer
  const [later, setLater] = useState('')
  const waiting = !!data?.request
  const hidden = later === offer?.digest
  const show =
    !!offer && !waiting && !hidden && compatible && Date.parse(offer.expires) > (data?.now ?? 0)
  return (
    <section
      aria-labelledby="update-heading"
      className="min-w-0 space-y-3 rounded-2xl border border-gray-200 bg-white p-5 text-sm dark:border-gray-700 dark:bg-gray-950"
    >
      <h2 id="update-heading" className="text-lg font-semibold">
        {show ? 'Heard Server ' + offer.version + ' is available' : 'Software updates'}
      </h2>
      <p>
        Installed {data?.installed ?? serverVersion}
        {report && ' · ' + (report.channel === 'stable' ? 'Stable' : 'Preview')}
      </p>
      {error && <p role="alert">{error}</p>}
      <div role="status">
        {!data ? (
          error ? (
            ''
          ) : (
            'Checking update status…'
          )
        ) : !report ? (
          'Connect an update runner to check for releases.'
        ) : waiting && ['building', 'switching'].includes(report.phase) ? (
          phases[report.phase]
        ) : !online ? (
          'The update runner is offline.'
        ) : !compatible ? (
          'Waiting for the runner to confirm the installed version.'
        ) : waiting ? (
          data.request?.action === 'update' ? (
            'Update queued…'
          ) : (
            'Checking for updates…'
          )
        ) : hidden ? (
          'Update postponed until your next visit.'
        ) : show ? (
          <>
            <p className="break-words">{offer.summary}</p>
            <p className="mt-2">Web only · A brief restart may interrupt your session.</p>
          </>
        ) : (
          phases[report.phase]
        )}
      </div>
      {report?.checked && (
        <p className="text-muted-foreground">
          Last checked {new Date(report.checked).toLocaleString()}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {show && (
          <>
            <button
              className="min-h-11 rounded-full bg-gray-900 px-5 text-white disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900"
              disabled={busy || !!error}
              onClick={() => onRequest(offer)}
            >
              Update now
            </button>
            <a
              className="inline-flex min-h-11 items-center px-2 underline"
              href={'https://github.com/blittersptyltd/heard/releases/tag/server-v' + offer.version}
              target="_blank"
              rel="noreferrer"
            >
              Release notes
            </a>
            <button className={button} disabled={busy} onClick={() => setLater(offer.digest)}>
              Remind me later
            </button>
          </>
        )}
        {!show && !waiting && compatible && (
          <button
            className={button}
            disabled={busy}
            onClick={() => {
              setLater('')
              onRequest()
            }}
          >
            Check for updates
          </button>
        )}
        {!show && !waiting && data?.installed && (
          <a
            className="inline-flex min-h-11 items-center px-2 underline"
            target="_blank"
            rel="noreferrer"
            href={'https://github.com/blittersptyltd/heard/releases/tag/server-v' + data.installed}
          >
            Installed release notes
          </a>
        )}
        {error && (
          <button className={button} onClick={() => location.reload()}>
            Refresh
          </button>
        )}
      </div>
    </section>
  )
}

export function OwnerSignIn({ localOwner }: { localOwner: boolean }) {
  return (
    <section
      aria-labelledby="update-heading"
      className="min-w-0 space-y-3 rounded-2xl border border-gray-200 bg-white p-5 text-sm dark:border-gray-700 dark:bg-gray-950"
    >
      <h2 id="update-heading" className="text-lg font-semibold">
        Software updates
      </h2>
      <p role="alert">
        Sign in again as the primary owner to check the latest update status. If you already
        requested an update, check its progress before trying again.
      </p>
      <form method="get" action={localOwner ? '/server-admin' : '/api/operator/sso/start'}>
        <button type="submit" className={button}>
          {localOwner ? 'Sign in to Heard Admin' : 'Sign in with Cloudflare'}
        </button>
      </form>
    </section>
  )
}

export function AdminUpdates({ localOwner }: { localOwner: boolean }) {
  const [needsSignIn, setNeedsSignIn] = useState(false)
  const [data, setData] = useState<UpdateState>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [nonce, refresh] = useState(0)
  const url = '/api/operator/updates'
  useEffect(() => {
    if (busy || needsSignIn) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      let delay = 5000
      try {
        const res = await fetch(url, { cache: 'no-store' })
        if (stopped) return
        if (res.status === 401 || res.status === 403) {
          setNeedsSignIn(true)
          return
        }
        if (!res.ok) throw Error()
        const next: UpdateState = await res.json()
        if (!stopped) {
          setData(next)
          setError('')
        }
        delay = next.request ? 3000 : 45000
      } catch {
        if (!stopped) setError('Cannot reach the update service. Retrying…')
      }
      if (!stopped) timer = setTimeout(poll, delay)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [nonce, busy, needsSignIn])
  async function request(offer?: Offer) {
    if (busy || needsSignIn) return
    setBusy(true)
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          offer
            ? { action: 'update', version: offer.version, digest: offer.digest }
            : { action: 'check' },
        ),
      })
      // The session can expire between the last poll and a click. Never replay
      // an approval after signing in, even if the offer is still available.
      if (res.status === 401 || res.status === 403) {
        setNeedsSignIn(true)
        return
      }
      const next = await res.json()
      if (!res.ok) {
        setError(next.error || 'Could not queue the request.')
        return
      }
      setData(next)
      setError('')
      refresh((n) => n + 1)
    } catch {
      setError('Could not confirm the request. Refresh to check its status.')
    } finally {
      setBusy(false)
    }
  }
  if (needsSignIn) return <OwnerSignIn localOwner={localOwner} />
  return <UpdateCard data={data} error={error} busy={busy} onRequest={request} />
}
