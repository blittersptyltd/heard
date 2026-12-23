import { sqliteCode } from './local-store.js'
import { HermesStartupError } from './hermes-startup.js'

// Only local labels and allowlisted codes can reach service logs. Never include
// upstream response text, paths, account identifiers or native error messages.
export function startupReason(error: unknown): string {
  if (error instanceof HermesStartupError) return error.code
  const code = sqliteCode(error)
  if (code) return `sqlite=${code}`
  if (error && typeof error === 'object') {
    if ('statusCode' in error) {
      const status = error.statusCode
      if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599)
        return `http=${status}`
    }
    if (
      'code' in error &&
      typeof error.code === 'string' &&
      [
        'EACCES',
        'EPERM',
        'ENOENT',
        'ENOSPC',
        'EIO',
        'EROFS',
        'EMFILE',
        'ECONNREFUSED',
        'ECONNRESET',
        'ETIMEDOUT',
        'ENOTFOUND',
        'EAI_AGAIN',
      ].includes(error.code)
    )
      return error.code
  }
  return 'unknown'
}

export class HermesLifecycle {
  private since = 0
  private previous = 0
  private timings: string[] = []
  private phase: 'startup' | 'shutdown' = 'startup'
  stage = 'local configuration'

  // Process uptime includes module loading before the CLI entry point.
  enter(stage: string) {
    const now = Math.round(process.uptime() * 1000)
    this.timings.push(`${this.stage}=${now - this.previous}ms`)
    this.previous = now
    this.stage = stage
  }

  stopping() {
    this.phase = 'shutdown'
    this.since = this.previous = Math.round(process.uptime() * 1000)
    this.timings = []
    this.stage = 'drain workers'
  }

  synced() {
    console.error(
      `Hermes first sync pid=${process.pid} total=${Math.round(process.uptime() * 1000)}ms`,
    )
  }

  report(outcome: 'ready' | 'complete' | 'failed', error?: unknown) {
    const stage = this.stage
    this.enter(outcome)
    const failure = outcome === 'failed' ? ` stage=${stage} reason=${startupReason(error)}` : ''
    console.error(
      `Hermes ${this.phase} ${outcome} pid=${process.pid} total=${this.previous - this.since}ms${failure} (${this.timings.join(', ')})`,
    )
  }
}
