// One read-only channel per tab. A broadcast contains only the SHA-256 key of a
// public object. Its contents never replace an authorised API response.
type Listener = () => void
type Entry = { listeners: Set<Listener>; dirty: boolean; timer?: ReturnType<typeof setTimeout> }
const entries = new Map<string, Entry>()
const keys = new Map<string, Entry>()
// Feed IDs arrive with the first snapshot. Keep a short, bounded set of
// unmatched signals so an insert during that request survives registration.
const early = new Map<string, number>()
const recovery = new Set<Listener>()
const topic = 'heard:discussion:v1'
let connected = false
let started = false
let close: (() => void) | undefined
let timer: ReturnType<typeof setInterval> | undefined
let generation = 0
let missed = false
const initial = new Set<Listener>()
let grace: ReturnType<typeof setTimeout> | undefined
let reopen: ReturnType<typeof setTimeout> | undefined
function flushInitial() {
  clearTimeout(grace)
  grace = undefined
  for (const refresh of initial) refresh()
  initial.clear()
}

async function index(ref: string, entry: Entry) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ref))
  const key = Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('')
  if (entries.get(ref) !== entry) return
  keys.set(key, entry)
  const until = early.get(key)
  early.delete(key)
  if (until && until > Date.now()) schedule(entry)
}

function schedule(entry: Entry) {
  entry.dirty = true
  if (entry.timer || document.hidden) return
  entry.timer = setTimeout(() => {
    entry.timer = undefined
    if (document.hidden) return
    entry.dirty = false
    for (const notify of entry.listeners) notify()
  }, 0)
}

function reconcile() {
  if (document.hidden || !navigator.onLine) {
    missed = true
    return
  }
  missed = !connected
  initial.clear()
  for (const refresh of recovery) refresh()
}
function visible() {
  if (document.hidden) return
  if (missed || !connected) reconcile()
  else for (const entry of entries.values()) if (entry.dirty) schedule(entry)
}
function status(online: boolean) {
  if (timer && connected === online) return
  connected = online
  clearInterval(timer)
  // The slower safety check also catches visibility or moderation changes.
  timer = setInterval(reconcile, online ? 300_000 : 30_000)
}
async function connect(run: number) {
  if (!globalThis.crypto?.subtle) return
  const receive = (key: string) => {
    if (generation !== run) return
    const entry = keys.get(key)
    if (entry) schedule(entry)
    else if (typeof key === 'string' && /^[0-9a-f]{64}$/.test(key)) {
      if (early.size >= 256) early.delete(early.keys().next().value!)
      early.set(key, Date.now() + 15000)
    }
  }
  const joined = () => {
    if (generation !== run) return
    status(true)
    clearTimeout(reopen)
    if (missed) reconcile()
    else flushInitial()
  }
  if (process.env.HEARD_LIVE_STREAM === '1' && typeof EventSource !== 'undefined') {
    const source = new EventSource('/api/activitypub/live')
    close = () => source.close()
    source.onopen = joined
    source.onmessage = (event) => receive(event.data)
    source.addEventListener('recover', () => {
      if (generation === run) reconcile()
    })
    source.onerror = () => {
      if (generation !== run) return
      missed = true
      status(false)
      // Transient disconnections are handled by EventSource itself.
      if (source.readyState === EventSource.CLOSED) {
        clearTimeout(reopen)
        reopen = setTimeout(() => {
          if (generation === run && !connected) void connect(++generation).catch(() => {})
        }, 10000)
      }
    }
    return
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key?.startsWith('sb_publishable_')) return
  const { createClient } = await import('@supabase/supabase-js')
  if (generation !== run) return
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const channel = client.channel(topic, { config: { private: true } })
  close = () => {
    void client.removeChannel(channel).finally(() => client.realtime.disconnect())
  }
  channel
    .on('broadcast', { event: 'changed' }, ({ payload }) => {
      receive(payload?.key)
    })
    .subscribe((state) => {
      if (generation !== run) return
      if (state === 'SUBSCRIBED') {
        joined()
      } else {
        missed = true
        status(false)
        // The SDK rejoins transient failures. A closed channel has been removed.
        if (state === 'CLOSED') {
          clearTimeout(reopen)
          reopen = setTimeout(() => {
            if (generation !== run || connected) return
            generation++
            close?.()
            void connect(generation).catch(() => {})
          }, 5000)
        }
      }
    })
}

function start() {
  if (started) return
  started = true
  status(false)
  document.addEventListener('visibilitychange', visible)
  window.addEventListener('online', reconcile)
  window.addEventListener('pageshow', visible)
  void connect(++generation).catch(() => {
    /* Fallback remains active. */
  })
}
function stopIfIdle() {
  if (entries.size || recovery.size) return
  generation++
  close?.()
  close = undefined
  started = connected = missed = false
  early.clear()
  clearInterval(timer)
  timer = undefined
  clearTimeout(reopen)
  clearTimeout(grace)
  grace = undefined
  initial.clear()
  document.removeEventListener('visibilitychange', visible)
  window.removeEventListener('online', reconcile)
  window.removeEventListener('pageshow', visible)
}

export function watchDiscussion(ref: string, notify: Listener) {
  let entry = entries.get(ref)
  if (!entry) {
    entry = { listeners: new Set(), dirty: false }
    entries.set(ref, entry)
    void index(ref, entry).catch(() => {})
  }
  entry.listeners.add(notify)
  start()
  return () => {
    entry.listeners.delete(notify)
    if (entry.listeners.size) return
    clearTimeout(entry.timer)
    entries.delete(ref)
    for (const [key, item] of keys) if (item === entry) keys.delete(key)
    stopIfIdle()
  }
}

export function onDiscussionRecovery(refresh: Listener, loadOnJoin = false) {
  recovery.add(refresh)
  start()
  if (loadOnJoin) {
    if (
      connected ||
      (!process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY && process.env.HEARD_LIVE_STREAM !== '1')
    )
      refresh()
    else {
      // Subscribe before loading so a signal during the first GET cannot be
      // lost. Never block rendering indefinitely on a filtered WebSocket.
      initial.add(refresh)
      grace ??= setTimeout(() => {
        missed = true
        flushInitial()
      }, 1000)
    }
  }
  return () => {
    initial.delete(refresh)
    recovery.delete(refresh)
    stopIfIdle()
  }
}
