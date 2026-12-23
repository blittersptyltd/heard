import { setTimeout as delay } from 'node:timers/promises'
import type { HermesTransport } from './hermes-client.js'

/** Fixed diagnostics only. Never include upstream bodies, tokens, or Python stderr. */
const failures = {
  gateway_unavailable: [true, 'Hermes gateway is not reachable yet.'],
  gateway_authentication_failed: [
    false,
    'Hermes rejected authentication. Check the existing gateway credentials; do not re-pair.',
  ],
  gateway_response_invalid: [
    false,
    'Hermes returned an invalid response. Check the installed gateway version and endpoint.',
  ],
  gateway_request_rejected: [
    false,
    'Hermes rejected the request. Check the existing endpoint and profile.',
  ],
  gateway_capabilities_unsupported: [
    false,
    'Durable Hermes submissions unavailable. Update Hermes before starting this connector.',
  ],
  bot_chat_unavailable: [
    true,
    'The selected profile’s Bot Chat is not available yet. Open it in Hermes; the existing Heard binding will be preserved.',
  ],
  bot_chat_ambiguous: [
    false,
    'More than one Bot Chat was found. Inspect the selected Hermes profile; no session was selected.',
  ],
  native_discovery_failed: [true, 'The selected profile’s local Hermes gateway is not ready yet.'],
  native_websocket_failed: [true, 'The local Hermes gateway connection is not ready yet.'],
  native_connection_failed: [true, 'The local Hermes gateway connection was interrupted.'],
  native_response_timeout: [
    true,
    'Hermes did not answer before the operation deadline. No fallback gateway was started.',
  ],
  native_process_exited: [
    true,
    'Hermes Python exited before replying. Check the selected Python executable and installed Hermes source.',
  ],
  native_request_failed: [true, 'Hermes could not complete the request yet.'],
  native_bootstrap_failed: [
    false,
    'Hermes Python bootstrap failed. Check the existing source and managed Python installation.',
  ],
  native_imports_failed: [
    false,
    'Hermes bridge imports failed. Check the existing source, Python and gateway version.',
  ],
  native_python_unavailable: [
    false,
    'The configured Hermes Python could not be started. Check its path and executable permissions.',
  ],
  native_authentication_failed: [
    false,
    'Local Hermes gateway authentication was denied. Check profile ownership and socket credentials; do not re-pair.',
  ],
  native_protocol_unsupported: [
    false,
    'The local gateway protocol is unsupported. Update the installed Hermes gateway.',
  ],
  native_nonlocal_gateway: [
    false,
    'The native gateway must be local. Refusing to connect to another host.',
  ],
} as const
export type HermesStartupCode = keyof typeof failures
export class HermesStartupError extends Error {
  readonly retryable: boolean
  constructor(readonly code: HermesStartupCode) {
    super(`${code}: ${failures[code][1]}`)
    this.retryable = failures[code][0]
  }
}

/** Only allowlisted native errors acquire startup retry semantics. */
export function nativeStartupFailure(code: string): HermesStartupError | undefined {
  if (Object.hasOwn(failures, code)) return new HermesStartupError(code as HermesStartupCode)
  if (code === 'permission_denied') return new HermesStartupError('native_authentication_failed')
  if (['busy', 'session_busy', 'not_found', 'request_failed'].includes(code))
    return new HermesStartupError('native_request_failed')
  return undefined
}

/** Read-only readiness checks, indefinitely. Never registers, binds, submits or publishes presence. */
export async function waitForHermes(
  hermes: Pick<HermesTransport, 'probe' | 'botSession' | 'resetBridge'>,
  options: {
    signal: AbortSignal
    report: (message: string) => void
    sleep?: (milliseconds: number, signal: AbortSignal) => Promise<void>
  },
): Promise<boolean> {
  let attempt = 0
  const sleep = options.sleep ?? ((ms, signal) => delay(ms, undefined, { signal }))
  while (!options.signal.aborted) {
    try {
      await hermes.probe()
      if (options.signal.aborted) return false
      await hermes.botSession()
      if (options.signal.aborted) return false
      if (attempt)
        options.report(
          'Hermes gateway and Bot Chat are ready. Resuming the existing Heard connection.',
        )
      return true
    } catch (error) {
      if (options.signal.aborted) return false
      if (!(error instanceof HermesStartupError) || !error.retryable) throw error
      await hermes.resetBridge?.()
      const milliseconds = Math.min(30_000, 1000 * 2 ** Math.min(attempt++, 5))
      options.report(
        `Waiting for Hermes (${error.message}) Retrying in ${milliseconds / 1000}s; existing pairing and queued work retained.`,
      )
      try {
        await sleep(milliseconds, options.signal)
      } catch (error) {
        if (!options.signal.aborted) throw error
      }
    }
  }
  return false
}
