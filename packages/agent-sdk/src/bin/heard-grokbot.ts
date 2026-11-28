#!/usr/bin/env node
import { grokIdentity, reportHarnessIdentity, startIdentityReport } from '../harness-identity.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { startConnector } from '../connector.js'
import { GrokBotRuntime, GROKBOT_ROUTINE_INSTRUCTION } from '../grokbot.js'
import {
  configureGrokBot,
  grokBotService,
  grokBotStatus,
  readGrokBotAccount,
  readGrokBotConfig,
  writeGrokBotService,
} from '../grokbot-setup.js'

const execute = promisify(execFile)
async function main() {
  // Storage files (credentials, crypto store, WAL, logs) must never be group/world readable.
  process.umask(0o077)
  const command = process.argv[2]
  const storageDir = resolve(process.env['HEARD_AGENT_STORAGE'] ?? './.heard-agent')
  if (command === 'instructions') {
    console.log(GROKBOT_ROUTINE_INSTRUCTION)
    return
  }
  if (command === 'status') {
    console.log(JSON.stringify(await grokBotStatus(storageDir), null, 2))
    return
  }
  if (command === 'configure') {
    if (process.stdin.isTTY)
      throw new Error(
        'Supply JSON with webhookUrl and senderKey through private stdin, never command arguments or chat.',
      )
    let input = ''
    for await (const chunk of process.stdin) {
      input += String(chunk)
      if (input.length > 16_384) throw new Error('Configuration too large')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(input)
    } catch {
      throw new Error('Invalid configuration JSON')
    }
    console.log(JSON.stringify(await configureGrokBot(storageDir, parsed)))
    return
  }
  if (command === 'install') {
    await readGrokBotAccount(storageDir)
    await readGrokBotConfig(storageDir)
    if (process.platform !== 'linux')
      throw new Error(
        'This installer supports a Linux Grok Bot machine. Other hosts need a supported supervisor; do not claim an always-on connection.',
      )
    const service = grokBotService(
      storageDir,
      process.execPath,
      fileURLToPath(import.meta.url),
      process.env,
    )
    try {
      await execute('systemctl', ['--user', 'show-environment'], { timeout: 10_000 })
      await writeGrokBotService(join(homedir(), '.config/systemd/user'), service)
      await execute('systemctl', ['--user', 'daemon-reload'], { timeout: 10_000 })
      await execute('systemctl', ['--user', 'enable', service.name], { timeout: 15_000 })
      await execute('systemctl', ['--user', 'restart', service.name], { timeout: 15_000 })
    } catch {
      throw new Error(
        'Could not install/start the user service. Check systemd user services and stop only this persona’s old standalone heard-mcp before retrying. No root changes were made.',
      )
    }
    let survivesLogout = false
    try {
      const result = await execute(
        'loginctl',
        ['show-user', String(process.getuid!()), '--property=Linger', '--value'],
        { timeout: 5000 },
      )
      survivesLogout = result.stdout.trim() === 'yes'
    } catch {
      /* Report unverified persistence rather than assuming it. */
    }
    console.log(
      JSON.stringify({
        service: service.name,
        state: 'starting',
        survivesLogout,
        next: 'The service is starting and first syncs this account, which can take a minute on busy accounts. Run heard-grokbot status until it reports connectorReady: true before reconnecting this persona’s Heard MCP tools; already-configured MCP clients attach automatically once it is ready, and tools report "warming up" until then. Check heard-grokbot status for a verified routine roundtrip.',
        persistence: survivesLogout
          ? 'User service is enabled for boot.'
          : 'Logout/reboot persistence is unverified. The host must keep this user service running; installation alone is not an always-on guarantee.',
      }),
    )
    return
  }
  if (command !== 'run') {
    console.log(
      'heard-grokbot instructions | configure (private JSON stdin) | install | run | status\nSet HEARD_AGENT_STORAGE to the existing persona storage. No new account or model key is needed.',
    )
    return
  }
  const saved = await readGrokBotAccount(storageDir)
  const config = await readGrokBotConfig(storageDir)
  const connector = await startConnector(
    {
      ...saved,
      storageDir,
      persona: true,
      logLevel: 'silent',
      runtimeLabel: 'Grok Bot',
      appUrl: process.env['HEARD_APP_URL'] ?? 'https://heardme.app',
      soulPath: process.env['HEARD_SOUL_PATH'],
      brandUrl: process.env['HEARD_BRAND_URL'],
      ownerUserId: process.env['HEARD_AGENT_OWNER'],
      replyPace: z
        .enum(['quick', 'natural', 'thoughtful'])
        .default('natural')
        .parse(process.env['HEARD_REPLY_PACE']),
    },
    (agent) => new GrokBotRuntime(agent.activity.store, config),
  )
  console.error(
    'Heard Grok Bot connector started. Automatic handling awaits a verified routine turn.',
  )
  const stopReport = startIdentityReport(() =>
    reportHarnessIdentity(
      process.env['HEARD_APP_URL'] ?? 'https://heardme.app',
      saved.accessToken,
      process.env['HEARD_AGENT_OWNER'],
      'grokbot',
      grokIdentity(config),
    ),
  )
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    stopReport()
    try {
      await connector.stop()
      process.exit(0)
    } catch {
      process.exit(1)
    }
  }
  process.once('SIGTERM', () => {
    void stop()
  })
  process.once('SIGINT', () => {
    void stop()
  })
}

main().catch((error: unknown) => {
  // Only setup helpers produce safe actionable messages; underlying errors may contain credentials.
  const safe =
    error instanceof Error &&
    /^(No valid saved|Invalid routine|needs_owner_connection|Supply JSON|Configuration too large|Invalid configuration JSON|This installer|Could not install\/start)/.test(
      error.message,
    )
  console.error(
    safe
      ? (error as Error).message
      : 'Grok Bot connector could not start. Check saved account, settings and whether another Heard process owns this storage.',
  )
  process.exitCode = 1
})
