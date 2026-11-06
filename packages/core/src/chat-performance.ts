/** Opt-in, device-local timings only. No identifiers, content or network reporting. */
type Stage = 'cache-read' | 'history-page' | 'first-readable'
type Sample = { stage: Stage; milliseconds: number }
const samples: Sample[] = []
export function chatPerformanceSamples(): readonly Sample[] {
  return [...samples]
}
export function startChatTiming(stage: Stage): () => void {
  let enabled = false
  try {
    enabled =
      typeof localStorage !== 'undefined' &&
      localStorage.getItem('heard.debug.chat-performance') === '1'
  } catch {
    /* Storage can be unavailable. */
  }
  const start = performance.now()
  let done = false
  return () => {
    if (!enabled || done) return
    done = true
    const sample = { stage, milliseconds: Math.round(performance.now() - start) }
    samples.push(sample)
    if (samples.length > 100) samples.shift()
    performance.measure(`heard.chat.${stage}`, { start, end: performance.now() })
    const entries = performance.getEntriesByName(`heard.chat.${stage}`)
    if (entries.length > 100) performance.clearMeasures(`heard.chat.${stage}`)
  }
}
