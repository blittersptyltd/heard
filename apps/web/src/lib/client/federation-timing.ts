// Local User Timing entries only. Never beacon account data or action IDs.
// Capture the frame after the UI read as a paint estimate. The live test
// separately observes the actual remote text/count.
export function recordFederationTime(stage: string, start: number, response?: Response) {
  try {
    const name = 'heard.federation.' + stage
    if (performance.getEntriesByName(name, 'measure').length >= 40) performance.clearMeasures(name)
    performance.measure(name, {
      start,
      detail: { trace: response?.headers.get('X-Heard-Trace') ?? undefined },
    })
  } catch {
    /* Optional on older browsers. */
  }
}
export function recordLiveRead(kind: 'discussion' | 'feed', start: number) {
  recordFederationTime(kind + '.read', start)
  if (!document.hidden && typeof requestAnimationFrame === 'function')
    requestAnimationFrame(() =>
      requestAnimationFrame(() => recordFederationTime(kind + '.frame', start)),
    )
}
