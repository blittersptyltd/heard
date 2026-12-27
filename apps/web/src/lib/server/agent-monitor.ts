import 'server-only'
import { z } from 'zod'
import { matrixServerFetch } from './matrix-fetch'
import { createAdminClient } from './supabase-admin'
import { serverEnv } from './env'
import { requestHostWake } from './grokbot-wake'

const targetSchema = z.object({
  wakeOnOutage: z.boolean().optional(),
  name: z.string().trim().min(1).max(50),
  host: z.string().trim().min(1).max(50),
  user: z.string().regex(/^@(ai|agent)\.[a-z0-9_.=-]+:[a-z0-9.-]+$/),
  device: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
})
type Target = z.infer<typeof targetSchema>
const observation = z.object({
  seen: z.number().nullable(),
  misses: z.number(),
  errors: z.number(),
  offline: z.boolean(),
  wake: z
    .object({
      at: z.number(),
      result: z.enum(['accepted', 'failed', 'skipped']),
    })
    .optional(),
})
type Observation = z.infer<typeof observation>
type Observations = Record<string, Observation>
const inventory = z.object({
  targets: z.array(targetSchema).min(1).max(24),
  notifications_enabled: z.boolean(),
  observations: z.record(z.string(), observation),
  notified: z.array(z.string()),
})
const staleMs = 5 * 60_000
const key = (t: Target) => t.user + '/' + t.device

// Fetch metadata only for the enrolled device. Never log responses or retain IPs.
export async function lastSeen(t: Target, token: string): Promise<number | null> {
  const path =
    '/_synapse/admin/v2/users/' +
    encodeURIComponent(t.user) +
    '/devices/' +
    encodeURIComponent(t.device)
  const res = await matrixServerFetch(path, {
    headers: { Authorization: 'Bearer ' + token },
  })
  const body = await res.json()
  if (res.status === 404 && body?.errcode === 'M_NOT_FOUND') return null
  if (
    !res.ok ||
    body?.device_id !== t.device ||
    !Number.isSafeInteger(body.last_seen_ts) ||
    body.last_seen_ts <= 0 ||
    body.last_seen_ts > Date.now() + 30_000
  )
    throw new Error('Device check unavailable')
  return body.last_seen_ts
}

export function assess(
  previous: Observation | undefined,
  reading: number | null | undefined,
  now: number,
): Observation {
  const prior = previous ?? { seen: null, misses: 0, errors: 0, offline: false }
  if (reading === undefined)
    return {
      seen: prior.seen,
      misses: prior.misses,
      offline: prior.offline,
      errors: prior.errors + 1,
    }
  const misses = reading === null ? prior.misses + 1 : 0
  return {
    seen: reading ?? prior.seen,
    misses,
    errors: 0,
    offline: reading === null ? prior.offline || misses >= 2 : now - reading >= staleMs,
  }
}

// One operator-selected resume routine per VM. Persist the attempt with the
// real readings so a long outage cannot cause a new webhook every two minutes.
async function recoverHost(targets: Target[], previous: Observations, current: Observations) {
  const deferred = new Set<string>()
  const pilots = targets.filter((t) => t.wakeOnOutage)
  for (const pilot of pilots) {
    if (pilots.some((t) => t !== pilot && t.host === pilot.host)) continue
    const members = targets.filter((t) => t.host === pilot.host)
    if (members.length < 2) continue
    const states = members.map((t) => current[key(t)]!)
    // The last syncs can straddle the five-minute threshold. If the whole
    // group stopped together, wait one poll before reporting a lone agent.
    const now = Date.now()
    if (
      states.some((s) => s.offline) &&
      states.some((s) => !s.offline) &&
      states.every(
        (s) =>
          !s.errors && !s.misses && s.seen !== null && Math.abs(now - s.seen - staleMs) < 60_000,
      )
    ) {
      for (const t of members) deferred.add(key(t))
      continue
    }
    // Any confirmed online connector rules out a whole-machine outage.
    if (states.some((s) => !s.offline && !s.errors && !s.misses)) continue
    const id = key(pilot)
    let wake = previous[id]?.wake
    // A missing device or a monitoring error isn't evidence of a sleeping VM.
    if (!wake && states.every((s) => s.offline && !s.errors && !s.misses)) {
      const at = Date.now()
      try {
        wake = { at, result: await requestHostWake(pilot.user, pilot.device) }
      } catch {
        // Never let an unavailable webhook prevent the next outage alert.
        wake = { at, result: 'failed' }
      }
    }
    if (!wake) continue
    current[id]!.wake = wake
    // Allow the existing minute cron to retry, then trust Matrix activity.
    if (Date.now() - wake.at < 90_000) {
      for (const t of members) deferred.add(key(t))
    }
  }
  return deferred
}

// Preserve any confirmed outage until a successful reading proves recovery.
// Diff individual devices, then group the notification so a host outage sends once.
export function changes(
  targets: Target[],
  observations: Observations,
  notified: string[],
  deferred = new Set<string>(),
) {
  const offline = targets.filter(
    (t) => observations[key(t)]!.offline && (!deferred.has(key(t)) || notified.includes(key(t))),
  )
  const blind = targets.filter((t) => observations[key(t)]!.errors >= 2)
  const next = [...offline.map(key), ...blind.map((t) => 'check/' + key(t))]
  const lines: string[] = []
  for (const host of new Set(targets.map((t) => t.host))) {
    const members = targets.filter((t) => t.host === host)
    const down = offline.filter((t) => t.host === host)
    const back = members.filter((t) => notified.includes(key(t)) && !down.includes(t))
    if (down.some((t) => !notified.includes(key(t)))) {
      if (down.length === members.length && members.length > 1)
        lines.push(host + ' may be offline. All ' + members.length + ' connectors are inactive.')
      else lines.push(host + ' — offline connectors: ' + down.map((t) => t.name).join(', '))
    }
    if (back.length) lines.push(host + ' recovered — ' + back.map((t) => t.name).join(', '))
  }
  if (blind.some((t) => !notified.includes('check/' + key(t))))
    lines.push(
      'Heard cannot check ' +
        (blind.length === targets.length
          ? 'Matrix device status'
          : blind.map((t) => t.name).join(', ')) +
        '. Connectivity is unconfirmed.',
    )
  if (!blind.length && notified.some((k) => k.startsWith('check/')))
    lines.push('Heard can check device status again.')
  return { next, message: lines.length ? ['Heard agent monitor', ...lines].join('\n') : '' }
}

export async function telegram(message: string) {
  const { token, chat } = z
    .object({
      token: z.string().regex(/^\d+:[a-zA-Z0-9_-]+$/),
      chat: z.string().regex(/^[1-9]\d+$/),
    })
    .parse(JSON.parse(process.env.HEARD_MONITOR_TELEGRAM || '{}'))
  const res = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text: message }),
  })
  if (!res.ok || (await res.json())?.ok !== true) throw new Error('Notification failed')
}

export async function checkAgents() {
  const token = serverEnv().HOMESERVER_ADMIN_ACCESS_TOKEN
  if (!token) throw new Error('Device checks not configured')
  const db = createAdminClient()
  const id = crypto.randomUUID()
  const { data, error } = await db
    .from('agent_connectivity_monitor')
    .update({ lease_id: id, lease_until: new Date(Date.now() + 90_000).toISOString() })
    .eq('id', true)
    .lt('lease_until', new Date().toISOString())
    .select('targets, notifications_enabled, observations, notified')
    .maybeSingle()
  if (error) throw new Error('Monitor lease failed')
  if (!data) return { skipped: true }
  const { targets, observations, notifications_enabled, notified } = inventory.parse(data)
  if (new Set(targets.map(key)).size !== targets.length) throw new Error('Duplicate enrollment')
  const readings = await Promise.allSettled(targets.map((t) => lastSeen(t, token)))
  const current: Observations = {}
  for (const [index, t] of targets.entries()) {
    const result = readings[index]!
    current[key(t)] = assess(
      observations[key(t)],
      result.status === 'fulfilled' ? result.value : undefined,
      Date.now(),
    )
  }
  const deferred = notifications_enabled
    ? await recoverHost(targets, observations, current)
    : new Set<string>()
  const { next, message } = changes(targets, current, notified, deferred)
  let failed = false
  if (notifications_enabled && message) {
    try {
      await telegram(message)
    } catch {
      failed = true
    }
  }
  const saved = await db
    .from('agent_connectivity_monitor')
    .update({
      observations: current,
      notified: notifications_enabled && !failed ? next : notified,
      lease_id: null,
      lease_until: new Date().toISOString(),
      checked_at: new Date().toISOString(),
      delivery_failed: failed,
    })
    .eq('id', true)
    .eq('lease_id', id)
    .select('id')
    .single()
  if (saved.error || failed) throw new Error('Monitor update failed')
  return {
    checked: targets.length,
    unavailable: readings.filter((r) => r.status === 'rejected').length,
  }
}
