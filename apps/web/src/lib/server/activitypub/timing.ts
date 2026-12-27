// One anonymous trace per request. Never log handles, event IDs, request
// headers, destinations, payloads or credentials.
export function federationTrace() {
  const start = performance.now()
  const trace = crypto.randomUUID()
  const steps: Record<string, number> = {}
  function mark(stage: string) {
    const elapsed = Math.round(performance.now() - start)
    if (stage === 'send' || stage === 'accepted') {
      const first = stage === 'send' ? 'firstSend' : 'firstAccepted'
      steps[first] ??= elapsed
    }
    steps[stage] = elapsed
  }
  return {
    mark,
    response(response: Response) {
      mark('saved')
      response.headers.set(
        'Server-Timing',
        Object.entries(steps)
          .map(([k, v]) => 'heard_' + k + ';dur=' + v)
          .join(', '),
      )
      response.headers.set('X-Heard-Trace', trace)
      return response
    },
    finish(action: string, failed = false) {
      mark('finished')
      console.info('Federation delivery', JSON.stringify({ trace, action, failed, ...steps }))
    },
  }
}
