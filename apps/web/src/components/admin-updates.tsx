'use client'
import { useEffect, useState } from 'react'
import { serverVersion } from '@/lib/server-version'
const phases = {
  idle: 'You’re up to date.',
  building: 'Preparing the web update',
  switching: 'Activating and verifying',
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
  request: { action: 'check' | 'update'; at?: string; version?: string } | null
  report: {
    channel: 'stable' | 'preview'
    phase: keyof typeof phases
    checked: string | null
    installed: string
    offer: Offer | null
  } | null
}
type Sending = false | 'check' | 'update'
type Activity = 'loading' | 'submitting' | 'checking' | 'queued' | 'building' | 'switching'
const stages = ['Queue', 'Prepare', 'Verify'] as const
const activityDetails = {
  loading: 'Reading the installed version and the latest report from your server.',
  submitting: 'Sending your approval to the server. You only need to do this once.',
  checking:
    'Looking for signed releases. This can take a minute. Results will appear here automatically.',
  queued:
    'Your request is saved. The server usually starts within a minute. This page updates automatically.',
  building:
    'Your current version stays online while the new build is prepared. This can take several minutes.',
  switching:
    'Your server is switching versions and checking that the web app responds. A brief interruption is normal.',
}

// Use server time for the initial offset, then tick locally between status reads.
// Keep the clock out of the live region so it isn't announced every second.
function Elapsed({ now, at }: { now: number; at: string }) {
  // Keyed by request timestamp so each poll keeps the same one-second cadence.
  const [initial] = useState(() => Math.max(0, now - Date.parse(at)))
  const [elapsed, setElapsed] = useState(initial)
  useEffect(() => {
    const start = Date.now() - initial
    const timer = setInterval(() => setElapsed(Math.max(0, Date.now() - start)), 1000)
    return () => clearInterval(timer)
  }, [initial])
  const seconds = Math.floor(elapsed / 1000)
  return (
    <span
      role="timer"
      aria-label="Time elapsed"
      className="shrink-0 text-xs tabular-nums text-gray-600 dark:text-gray-300"
    >
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} elapsed
    </span>
  )
}

function UpdateActivity({
  activity,
  data,
  delayed,
}: {
  activity: Activity
  data?: UpdateState
  delayed: boolean
}) {
  const at = data?.request?.at
  const step = (['queued', 'building', 'switching'] as const).findIndex(
    (phase) => phase === activity,
  )
  const title = {
    loading: 'Checking update status',
    submitting: 'Requesting update',
    checking: 'Checking for updates',
    queued: 'Update queued',
    building: phases.building,
    switching: phases.switching,
  }[activity]
  return (
    <div className="space-y-3 rounded-xl bg-gray-50 p-4 dark:bg-gray-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium" role="status">
          <span className="spinner shrink-0" aria-hidden="true" />
          <span>
            {delayed ? 'Waiting for a progress report' : title}
            {step >= 0 && data?.request?.version && ' · ' + data.request.version}
          </span>
        </div>
        {data && at && Number.isFinite(Date.parse(at)) && (
          <Elapsed key={at} now={data.now} at={at} />
        )}
      </div>
      {step >= 0 && (
        <ol aria-label="Installation progress" className="grid grid-cols-3 gap-2 text-xs">
          {stages.map((label, i) => (
            <li
              key={label}
              aria-current={step === i ? 'step' : undefined}
              className={i === step ? 'font-semibold' : 'text-gray-600 dark:text-gray-400'}
            >
              <span
                aria-hidden="true"
                className={
                  'mb-1.5 block h-1 rounded-full ' +
                  (i === step
                    ? 'bg-[var(--selected-ring)]'
                    : i < step
                      ? 'bg-gray-600 dark:bg-gray-300'
                      : 'bg-gray-200 dark:bg-gray-700')
                }
              />
              {i < step && <span aria-label="Completed">✓ </span>}
              {label}
            </li>
          ))}
        </ol>
      )}
      <p className="text-gray-600 dark:text-gray-300">
        {delayed && data?.heartbeat ? (
          <>
            Last server report at {new Date(data.heartbeat).toLocaleString()}. This page will keep
            checking automatically.
          </>
        ) : (
          activityDetails[activity]
        )}
      </p>
    </div>
  )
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
  busy: Sending
  error: string
  onRequest: (offer?: Offer) => void
}) {
  const report = data?.report
  const online = !!data?.heartbeat && Date.parse(data.heartbeat) > data.now - 120000
  const compatible = online && report?.installed === data?.installed
  const offer = report?.offer
  const [later, setLater] = useState('')
  const running =
    report?.phase === 'building' || report?.phase === 'switching' ? report.phase : null
  const waiting = !!data?.request || !!busy || !!running
  const hidden = later === offer?.digest
  const show =
    !!offer && !waiting && !hidden && compatible && Date.parse(offer.expires) > (data?.now ?? 0)
  function activity(): Activity | null {
    if (error) return null
    if (!data) return 'loading'
    if (busy) return busy === 'check' ? 'checking' : 'submitting'
    // During a build the runner only reports at stage boundaries.
    if (running) return running
    if (!compatible || !data.request) return null
    return data.request.action === 'check' ? 'checking' : 'queued'
  }
  const active = activity()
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
      {error ? (
        <p role="alert">{error}</p>
      ) : active ? (
        <UpdateActivity activity={active} data={data} delayed={!!running && !online} />
      ) : (
        <div role="status">
          {!report ? (
            'Connect an update runner to check for releases.'
          ) : !online ? (
            'The update runner is offline.'
          ) : !compatible ? (
            'Waiting for the runner to confirm the installed version.'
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
      )}
      {!active && report?.checked && (
        <p className="text-muted-foreground">
          Last checked {new Date(report.checked).toLocaleString()}
        </p>
      )}
      {(!waiting || error) && (
        <div className="flex flex-wrap items-center gap-2">
          {show && (
            <>
              <button
                className="min-h-11 rounded-full bg-gray-900 px-5 text-white disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900"
                disabled={!!busy || !!error}
                onClick={() => onRequest(offer)}
              >
                Update now
              </button>
              <a
                className="inline-flex min-h-11 items-center px-2 underline"
                href={
                  'https://github.com/blittersptyltd/heard/releases/tag/server-v' + offer.version
                }
                target="_blank"
                rel="noreferrer"
              >
                Release notes
              </a>
              <button className={button} disabled={!!busy} onClick={() => setLater(offer.digest)}>
                Remind me later
              </button>
            </>
          )}
          {!show && !waiting && compatible && (
            <button
              className={button}
              disabled={!!busy}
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
              href={
                'https://github.com/blittersptyltd/heard/releases/tag/server-v' + data.installed
              }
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
      )}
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
  const [busy, setBusy] = useState<Sending>(false)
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
        delay =
          next.request || next.report?.phase === 'building' || next.report?.phase === 'switching'
            ? 3000
            : 45000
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
    setError('')
    setBusy(offer ? 'update' : 'check')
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
