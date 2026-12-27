// Only the single persistent pilot schedules this. The web callback runs in
// Sydney, independently of Matrix session readiness and incoming traffic.
export function startKeepalive(callback: (message: object) => Promise<Response>) {
  let busy = false
  async function tick() {
    if (busy) return
    busy = true
    try {
      const response = await callback({ op: 'keepalive' })
      if (response.status === 204) return // Probe disabled in web configuration.
      if (response.status !== 200) {
        await response.body?.cancel()
        console.warn('Sydney keepalive callback failed', response.status)
        return
      }
      const { region, edge, status, ms, checkMs } = await response.json()
      if (region !== 'syd1' || status !== 204 || !Number.isFinite(ms))
        throw Error('Unexpected probe response')
      // The edge ID is optional on internal Vercel requests. Use request logs
      // to check the edge if the response omits it or contains a routing chain.
      const edgeHint = typeof edge === 'string' && /^[a-z0-9]{3,6}$/.test(edge) ? edge : 'unknown'
      console.info('Sydney keepalive', region, edgeHint, status, ms)
      if (Number.isFinite(checkMs)) console.info('Sydney check pool ms', checkMs)
      if (checkMs === null) console.warn('Sydney check pool unavailable')
    } catch {
      console.warn('Sydney keepalive unavailable')
    } finally {
      busy = false
    }
  }
  void tick()
  const timer = setInterval(tick, 20_000)
  timer.unref()
  return timer
}
