#!/usr/bin/env node
import { mkdir, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { z } from 'zod'
import { startConnector } from '../connector.js'
import { commandRuntimeAdapter, httpRuntimeAdapter } from '../runtime-adapter.js'

async function main() {
  // Storage files (credentials, crypto store, WAL, logs) must never be group/world readable.
  process.umask(0o077)
  const storageDir = resolve(process.env['HEARD_AGENT_STORAGE'] ?? './.heard-agent')
  await mkdir(storageDir, { recursive: true, mode: 0o700 })
  const saved = z
    .object({ accessToken: z.string().min(1), homeserverUrl: z.string().url() })
    .parse(JSON.parse(await readFile(join(storageDir, 'persona.json'), 'utf8')))
  const command = process.env['HEARD_RUNNER_COMMAND']?.trim()
  const endpoint = process.env['HEARD_RUNNER_URL']?.trim()
  if (Boolean(command) === Boolean(endpoint))
    throw new Error(
      'Configure exactly one HEARD_RUNNER_COMMAND or HEARD_RUNNER_URL for your existing agent runtime. A model API key is not required by Heard.',
    )
  const args = z.array(z.string()).parse(JSON.parse(process.env['HEARD_RUNNER_ARGS'] ?? '[]'))
  const adapter = command
    ? commandRuntimeAdapter(command, args)
    : httpRuntimeAdapter(endpoint!, z.string().min(16).parse(process.env['HEARD_RUNNER_TOKEN']))
  // A real handshake is required before claiming that this agent is ready.
  await adapter.probe()
  const connector = await startConnector(
    {
      ...saved,
      storageDir,
      persona: true,
      appUrl: process.env['HEARD_APP_URL'] ?? 'https://heardme.app',
      runtimeLabel: process.env['HEARD_AGENT_RUNTIME'] ?? 'Heard persistent connector',
      soulPath: process.env['HEARD_SOUL_PATH'],
      brandUrl: process.env['HEARD_BRAND_URL'],
      ownerUserId: process.env['HEARD_AGENT_OWNER'],
      replyPace: z
        .enum(['quick', 'natural', 'thoughtful'])
        .default('natural')
        .parse(process.env['HEARD_REPLY_PACE']),
      logLevel: 'silent',
    },
    adapter,
  )
  console.error(
    'Heard connector started. MCP tools use this process automatically. Check runtime_status for runner health.',
  )
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    await connector.stop()
    process.exit(0)
  }
  process.once('SIGTERM', () => {
    void stop()
  })
  process.once('SIGINT', () => {
    void stop()
  })
}

main().catch(() => {
  console.error(
    'Heard listener could not start. Check saved credentials, runner settings and the protocol handshake. Use the same persistent storage as heard-mcp.',
  )
  process.exitCode = 1
})
