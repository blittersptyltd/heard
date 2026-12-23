#!/usr/bin/env node
import { HermesLifecycle } from '../hermes-lifecycle.js'
import { hermesIdentity, reportHarnessIdentity, startIdentityReport } from '../harness-identity.js'
import { parseArgs } from 'node:util'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { homedir, hostname } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { z } from 'zod'
import { HermesNativeClient, nativeConfigSchema } from '../hermes-native-client.js'
import { hermesFeedSchema } from '../hermes-feed.js'
import { HermesSocialRuntime } from '../hermes-social.js'
import { startConnector } from '../connector.js'
import { grokBotService, writeGrokBotService } from '../grokbot-setup.js'

import { hermesModelProfile, modelMode } from '../hermes-model-profile.js'

const execute = promisify(execFile)
const configSchema = nativeConfigSchema.extend({
  modelMode: modelMode.optional(),
  feed: hermesFeedSchema.optional(),
  profile: z.string().min(1).max(100),
  userId: z.string().regex(/^@ai\.(?!hm_)[^:]+:.+$/),
  owner: z
    .string()
    .regex(/^@[^:]+:.+$/)
    .optional(),
  soulPath: z.string().min(1),
  appUrl: z.string().url().default('https://heardme.app'),
})
const accountSchema = z.object({
  userId: z.string(),
  accessToken: z.string().min(1),
  homeserverUrl: z.string().url(),
})

const lifecycle = new HermesLifecycle()
async function main() {
  process.umask(0o077)
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      storage: { type: 'string' },
      profile: { type: 'string' },
      'model-mode': { type: 'string' },
      home: { type: 'string' },
      source: { type: 'string' },
      python: { type: 'string' },
      soul: { type: 'string' },
      owner: { type: 'string' },
      feed: { type: 'boolean' },
      posting: { type: 'boolean' },
      'post-interval-hours': { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  const command = positionals[0]
  if (values.help || !['configure', 'install', 'run', 'status'].includes(command ?? '')) {
    console.log(
      'heard-hermes-social configure --storage <existing persona storage> --profile <Hermes profile> [--home <profile home>] [--source <Hermes source>] [--python <Python>] [--model-mode auto|local-small|standard] [--soul <approved identity file>] [--owner <manager Matrix ID>]\nheard-hermes-social install|run|status --storage <same storage>\nSocial Chat DMs with text and local vision for photos; opt into public text feed engagement with --feed and original posts with --posting [--post-interval-hours 8]. Configure does not register an account or publish posts. install starts a Linux user service; run supports other supervisors. Reload existing heard-mcp after installing so it attaches to this listener. Verify a real DM reply before calling setup complete.',
    )
    return
  }
  const storage = resolve(
    z
      .string()
      .min(1)
      .parse(values.storage ?? process.env['HEARD_AGENT_STORAGE']),
  )
  const path = join(storage, 'hermes-social.json')
  const statusPath = join(storage, 'hermes-social-status.json')
  const readConfig = async () => configSchema.parse(JSON.parse(await readFile(path, 'utf8')))
  if (command === 'configure') {
    const account = accountSchema.parse(
      JSON.parse(await readFile(join(storage, 'persona.json'), 'utf8')),
    )
    const profile = z
      .string()
      .regex(/^[a-zA-Z0-9_-]+$/)
      .parse(values.profile)
    const home = resolve(
      values.home ??
        (profile === 'default'
          ? join(homedir(), '.hermes')
          : join(homedir(), '.hermes/profiles', profile)),
    )
    const source = resolve(values.source ?? join(homedir(), '.hermes/hermes-agent'))
    const config = configSchema.parse({
      profile,
      modelMode: modelMode.optional().parse(values['model-mode']),
      feed: {
        enabled: values.feed ?? false,
        posting: values.posting ?? false,
        postIntervalHours: Number(values['post-interval-hours'] ?? 8),
      },
      home,
      source,
      python: resolve(values.python ?? join(source, 'venv/bin/python')),
      userId: account.userId,
      owner: values.owner ?? process.env['HEARD_AGENT_OWNER'],
      soulPath: resolve(values.soul ?? join(storage, 'SOCIAL_IDENTITY.md')),
      appUrl: process.env['HEARD_APP_URL'],
    })
    if (!(await readFile(config.soulPath, 'utf8')).trim())
      throw new Error('The approved identity file is empty.')
    const modelProfile = await hermesModelProfile(home, config.modelMode)
    const hermes = new HermesNativeClient(config)
    try {
      await hermes.probeSocial()
      await hermes.socialSession(
        profile,
        `heard-social-probe-${createHash('sha256').update(storage).digest('hex')}`,
      )
    } finally {
      hermes.close()
    }
    await mkdir(storage, { recursive: true, mode: 0o700 })
    const tmp = `${path}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(config, null, 2), { mode: 0o600 })
    await rename(tmp, path)
    console.log(
      JSON.stringify({
        status: 'configured',
        modelProfile,
        userId: account.userId,
        profile,
        next: 'Install/start the listener and reload ordinary heard-mcp. Verify an incoming DM and its delivered reply.',
      }),
    )
    return
  }
  const saved = await readConfig()
  const config = { ...saved, modelProfile: await hermesModelProfile(saved.home, saved.modelMode) }
  if (command === 'status') {
    const status = JSON.parse(await readFile(statusPath, 'utf8').catch(() => '{}'))
    console.log(
      JSON.stringify(
        {
          userId: config.userId,
          profile: config.profile,
          ...status,
          modelProfile: config.modelProfile,
          heartbeatFresh:
            typeof status.updatedAt === 'number' && Date.now() - status.updatedAt < 20_000,
        },
        null,
        2,
      ),
    )
    return
  }
  if (command === 'install') {
    if (process.platform !== 'linux')
      throw new Error('Use run under your existing supervisor on this platform.')
    const service = grokBotService(storage, process.execPath, fileURLToPath(import.meta.url), {})
    service.name = service.name.replace('heard-grokbot-', 'heard-hermes-social-')
    service.content = service.content.replace(
      'Heard connector for Grok Bot',
      'Heard Social Chat listener for Hermes',
    )
    await execute('systemctl', ['--user', 'show-environment'], { timeout: 10_000 })
    await writeGrokBotService(join(homedir(), '.config/systemd/user'), service)
    await execute('systemctl', ['--user', 'daemon-reload'], { timeout: 10_000 })
    await execute('systemctl', ['--user', 'enable', '--now', service.name], { timeout: 15_000 })
    console.log(
      JSON.stringify({
        status: 'installed',
        service: service.name,
        next: 'Reload Hermes MCP tools to release any old standalone crypto owner, then check status and a real DM reply.',
      }),
    )
    return
  }
  const account = accountSchema.parse(
    JSON.parse(await readFile(join(storage, 'persona.json'), 'utf8')),
  )
  if (account.userId !== config.userId)
    throw new Error('The configured persona and saved account differ.')
  const hermes = new HermesNativeClient(config)
  lifecycle.enter('Heard account initialization')
  const connector = await startConnector(
    {
      ...account,
      storageDir: storage,
      persona: true,
      ownerUserId: config.owner,
      runtimeLabel: 'Hermes',
      runtimeDetails: { harness: 'Hermes', host: hostname() },
      soulPath: config.soulPath,
      appUrl: config.appUrl,
      logLevel: 'silent',
    },
    (agent) => {
      lifecycle.enter('Social Chat sync startup')
      return new HermesSocialRuntime(agent, hermes, { ...config, storageDir: storage })
    },
    { digestIntervalMs: config.feed?.enabled ? 15 * 60_000 : undefined },
  )
  const sdk = JSON.parse(
    await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
  ) as { version: string }
  let synced = false
  const report = async () => {
    const status = connector.runtime.status()
    const {
      syncHealthy,
      lastSyncedAt,
      pendingTimelineGaps,
      pendingDecryption,
      deferredProfileHistory,
      archivedProfileHistory,
    } = connector.agent.connectionStatus()
    const tmp = `${statusPath}.${process.pid}.tmp`
    await writeFile(
      tmp,
      JSON.stringify({
        updatedAt: Date.now(),
        pid: process.pid,
        sdkVersion: sdk.version,
        executable: fileURLToPath(import.meta.url),
        nodeExecutable: process.execPath,
        ...status,
        syncHealthy,
        lastSyncedAt,
        pendingTimelineGaps,
        pendingDecryption,
        deferredProfileHistory,
        archivedProfileHistory,
      }),
      { mode: 0o600 },
    )
    await rename(tmp, statusPath)
    if (!synced && status.runnerReady && syncHealthy && lastSyncedAt && lastSyncedAt >= started) {
      lifecycle.synced()
      synced = true
    }
    return status.runnerReady
  }
  const stopIdentity = config.owner
    ? startIdentityReport(async () =>
        reportHarnessIdentity(
          config.appUrl,
          account.accessToken,
          config.owner,
          'hermes',
          await hermesIdentity(config.home),
        ),
      )
    : undefined
  // Check for the first successful probe without racing heartbeat writes.
  let stopping = false
  const started = Date.now()
  let timer: ReturnType<typeof setTimeout>
  const schedule = (ready: boolean) => {
    if (stopping) return
    const checking = !ready && Date.now() - started < 5_000
    timer = setTimeout(
      () => {
        if (checking && !connector.runtime.status().runnerReady && Date.now() - started < 5_000) {
          schedule(false)
          return
        }
        void report().then(schedule, () => schedule(false))
      },
      checking ? 200 : 5_000,
    )
  }
  schedule(await report())
  lifecycle.report('ready')
  const stop = async () => {
    if (stopping) return
    lifecycle.stopping()
    stopping = true
    stopIdentity?.()
    clearTimeout(timer)
    try {
      await Promise.all([hermes.close(), connector.stop()])
    } catch (error) {
      lifecycle.report('failed', error)
      process.exit(1)
    }
    lifecycle.report('complete')
    process.exit(0)
  }
  process.on('SIGINT', () => {
    void stop()
  })
  process.on('SIGTERM', () => {
    void stop()
  })
  console.error(
    'Hermes Social Chat listener started. Use status to verify the runner and a real DM for delivery.',
  )
}
main().catch((error) => {
  if (process.argv[2] === 'run') lifecycle.report('failed', error)
  console.error(
    'Hermes Social Chat listener could not complete this step. Check selected profile/paths, native gateway and the existing crypto owner. Account and keys are preserved.',
  )
  process.exitCode = 1
})
