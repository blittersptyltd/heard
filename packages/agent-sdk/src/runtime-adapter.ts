import { spawn } from 'node:child_process'
import { z } from 'zod'
import { runtimeResultSchema, type RuntimeAdapter, type RuntimeWork } from './runtime.js'

const readySchema = z.object({
  protocol: z.literal(1),
  status: z.literal('ready'),
  runtime: z.string().min(1).max(200),
})
const MAX_RESPONSE = 1_000_000

/** Owner-selected executable. JSON over stdin/stdout; no shell or audience-controlled arguments. */
export function commandRuntimeAdapter(command: string, args: string[] = []): RuntimeAdapter {
  const run = (payload: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false })
      let output = ''
      let bytes = 0
      let settled = false
      const finish = (error?: Error, value?: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error) {
          child.kill('SIGKILL')
          reject(error)
        } else resolve(value)
      }
      const timer = setTimeout(() => finish(new Error('Runner timed out.')), 120_000)
      child.stdout.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (bytes > MAX_RESPONSE) finish(new Error('Runner response too large.'))
        else output += chunk.toString()
      })
      // Do not forward output: runner errors may contain private content or credentials.
      child.stderr.resume()
      child.stdin.on('error', () => finish(new Error('Runner input failed.')))
      child.on('error', () => finish(new Error('Runner executable unavailable.')))
      child.on('close', (code) => {
        if (code !== 0) {
          finish(new Error('Runner command failed.'))
          return
        }
        try {
          finish(undefined, JSON.parse(output))
        } catch {
          finish(new Error('Runner must return one JSON result.'))
        }
      })
      child.stdin.end(JSON.stringify(payload))
    })
  return {
    async probe() {
      return readySchema.parse(await run({ protocol: 1, type: 'probe' }))
    },
    async run(work) {
      return runtimeResultSchema.parse(await run(work))
    },
  }
}

/** A runtime on this machine or an explicitly selected private HTTPS receiver. */
export function httpRuntimeAdapter(endpoint: string, token: string): RuntimeAdapter {
  const url = new URL(endpoint)
  if (url.username || url.password || url.hash || token.trim().length < 16)
    throw new Error(
      'Use a runtime URL without embedded credentials and a secret token of at least 16 characters.',
    )
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw new Error('Use HTTPS or a loopback HTTP runtime endpoint.')
  const request = async (body: RuntimeWork | { protocol: 1; type: 'probe' }): Promise<unknown> => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(body.type === 'task' ? { 'Idempotency-Key': body.task.id } : {}),
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
      throw new Error('Runtime endpoint did not return a successful JSON response.')
    let size = 0
    const chunks: Uint8Array[] = []
    const reader = response.body?.getReader()
    if (!reader) throw new Error('Empty runtime response.')
    while (true) {
      const { value: chunk, done } = await reader.read()
      if (done) break
      size += chunk.length
      if (size > MAX_RESPONSE) {
        await reader.cancel()
        throw new Error('Runtime response too large.')
      }
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString())
  }
  return {
    async probe() {
      return readySchema.parse(await request({ protocol: 1, type: 'probe' }))
    },
    async run(work) {
      return runtimeResultSchema.parse(await request(work))
    },
  }
}
