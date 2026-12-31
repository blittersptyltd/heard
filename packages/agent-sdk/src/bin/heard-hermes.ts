#!/usr/bin/env node
import { hermesIdentity, reportHarnessIdentity, startIdentityReport } from '../harness-identity.js'
import { characterReferenceBudget, hermesModelProfile, modelMode } from '../hermes-model-profile.js'
import { taskCharacterContext } from '../liven-context.js'
import { ProfileConnection } from '../profile-connection.js'
import { ensureHermesChannel, publishHermesChannel } from '../hermes-channel.js'
import { HermesStartupError, waitForHermes } from '../hermes-startup.js'
import { HermesCommands } from '../hermes-commands.js'
import { localPhotoPreview } from '../hermes-photo-preview.js'
import { HermesDesktopSync } from '../hermes-desktop-sync.js'
import { MAX_CONTROL_IMAGE_BYTES, ControlMediaError } from '../hermes-client.js'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { platform } from 'node:os'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { HeardAgent } from '../agent.js'
import { acquireConnectorLock } from '../connector-lock.js'
import { HermesClient, type HermesTransport } from '../hermes-client.js'
import { HermesNativeClient } from '../hermes-native-client.js'
import { HermesControl, controlConfigSchema } from '../hermes-control.js'
import { isPrivateControlRoom } from '../hermes-room.js'
import {
  connectionEnvironment,
  discoverHermesProfiles,
  pairHermes,
  readHermesConnection,
} from '../hermes-pairing.js'
import { parseArgs } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { integrationSetup } from '../hermes-integration-setup.js'
import { ensureDirectChat } from '../hermes-ensure.js'
import { PrivateSetupError } from '../hermes-registration.js'
import { HermesLifecycle } from '../hermes-lifecycle.js'

const lifecycle = new HermesLifecycle()

function diagnostic(error: unknown) {
  // Keep the real reason without credentials from transport errors.
  return (error instanceof Error ? `${error.name}: ${error.message}` : String(error))
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(access_token|token|password|secret)([=:\s]+)[^\s,;]+/gi, '$1$2[redacted]')
    .slice(0, 1000)
}

async function main() {
  process.umask(0o077)
  const command = process.argv[2]
  if (command === 'integrations' || command === 'herds') {
    const { values } = parseArgs({
      args: process.argv.slice(3),
      options: {
        connection: { type: 'string' },
        storage: { type: 'string' },
        home: { type: 'string' },
      },
    })
    const { serveIntegrationTools } = await import('../hermes-integrations.js')
    return serveIntegrationTools(
      values.storage && values.home
        ? { storage: values.storage, home: values.home }
        : z.string().min(1).parse(values.connection),
      command === 'herds',
    )
  }
  if (command === 'ensure') {
    const { values } = parseArgs({
      args: process.argv.slice(3),
      options: {
        'social-user-id': { type: 'string' },
        owner: { type: 'string' },
        name: { type: 'string' },
      },
    })
    console.log(
      JSON.stringify(
        await ensureDirectChat({
          socialUserId: values['social-user-id'],
          owner: values.owner,
          name: values.name,
        }),
      ),
    )
    return
  }
  if (command === 'profiles') {
    const { values } = parseArgs({
      args: process.argv.slice(3),
      options: { root: { type: 'string' } },
    })
    const profiles = await discoverHermesProfiles(values.root)
    const result = await Promise.all(
      profiles.map(async (profile) => ({
        ...profile,
        modelProfile: await hermesModelProfile(profile.home),
      })),
    )
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (command === 'pair') return pairHermes(process.argv.slice(3))
  // Host-only opt-in. Saved connections replace HEARD_* below. Keep only
  // this path locally, without forwarding it to any child process.
  const photoDirectory = process.env['HEARD_HERMES_PHOTO_DIR']
  delete process.env['HEARD_HERMES_PHOTO_DIR']
  let connectionPath: string | undefined
  if (process.argv.length > 3) {
    const { values } = parseArgs({
      args: process.argv.slice(3),
      options: { connection: { type: 'string' } },
    })
    if (values.connection) {
      connectionPath = resolve(values.connection)
      const env = connectionEnvironment(await readHermesConnection(values.connection))
      for (const key of Object.keys(process.env))
        if (key.startsWith('HEARD_')) delete process.env[key]
      Object.assign(process.env, env)
    }
  }
  if (!['configure', 'run', 'probe'].includes(command ?? '')) {
    console.log(
      'heard-hermes ensure --social-user-id <existing public Matrix ID> --owner <manager Matrix ID> --name <private chat name> | profiles [--root <Hermes root>] | pair --profile <profile> --owner <Heard handle> --name <chat name> --computer <computer name> [--model-mode auto|local-small|standard] [--source <Hermes source>] [--python <Python executable>] [--home <profile home>] [--storage <private storage>] | run --connection <saved connection file> | configure | probe. See the agent SDK README.',
    )
    return
  }
  const storageDir = resolve(z.string().min(1).parse(process.env['HEARD_AGENT_STORAGE']))
  await mkdir(storageDir, { recursive: true, mode: 0o700 })
  const release = acquireConnectorLock(storageDir)
  let agent: HeardAgent | undefined
  let hermes: HermesTransport | undefined
  let snapshotHermes: HermesTransport | undefined
  let mirrorHermes: HermesTransport | undefined
  let stopping = false
  const shutdown = new AbortController()
  const pause = async (ms: number, wake?: AbortSignal) => {
    if (stopping) return
    const signal = wake ? AbortSignal.any([shutdown.signal, wake]) : shutdown.signal
    try {
      await delay(ms, undefined, { signal })
    } catch (error) {
      if (!signal.aborted) throw error
    }
  }
  const stop = () => {
    if (stopping) return
    lifecycle.stopping()
    stopping = true
    // Quiesce intake now. close() below waits for the current sync and gap page.
    agent?.stop()
    shutdown.abort()
    hermes?.close?.()
    mirrorHermes?.close?.()
    if (snapshotHermes !== mirrorHermes) snapshotHermes?.close?.()
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  try {
    const configPath = join(storageDir, 'hermes-control.json')
    const native = process.env['HEARD_HERMES_TRANSPORT'] === 'native'
    const modelProfile = native
      ? await hermesModelProfile(
          z.string().min(1).parse(process.env['HEARD_HERMES_HOME']),
          modelMode.optional().parse(process.env['HEARD_HERMES_MODEL_MODE']),
        )
      : 'standard'
    const desktopSyncEnabled = native && process.env['HEARD_HERMES_DESKTOP_SYNC'] !== '0'
    if (process.env['HEARD_HERMES_DESKTOP_SYNC'] === '1' && !native)
      throw new Error('Desktop sync requires the native Hermes gateway.')
    const profile = z.string().min(1).parse(process.env['HEARD_HERMES_PROFILE'])
    const gatewayUrl = native
      ? pathToFileURL(resolve(z.string().min(1).parse(process.env['HEARD_HERMES_HOME']))).href
      : (process.env['HEARD_HERMES_URL'] ?? 'http://127.0.0.1:8377')
    const nativeClient = (background = false) =>
      new HermesNativeClient(
        {
          python: z.string().min(1).parse(process.env['HEARD_HERMES_PYTHON']),
          source: z.string().min(1).parse(process.env['HEARD_HERMES_SOURCE']),
          home: z.string().min(1).parse(process.env['HEARD_HERMES_HOME']),
        },
        undefined,
        background,
      )
    hermes = native
      ? nativeClient()
      : new HermesClient({
          url: gatewayUrl,
          profile,
          token: z.string().min(16).parse(process.env['HEARD_HERMES_TOKEN']),
        })
    if (command === 'probe') {
      lifecycle.enter('Hermes readiness probe')
      await hermes.probe()
      await hermes.botSession()
      console.log(
        `Hermes transport ready; canonical Bot Chat found; durable run replay supported. Model profile: ${modelProfile}. No task submitted.`,
      )
      return
    }
    const saved = z
      .object({ homeserverUrl: z.string().url(), accessToken: z.string().min(1) })
      .parse(JSON.parse(await readFile(join(storageDir, 'persona.json'), 'utf8')))
    const existing =
      command === 'run'
        ? controlConfigSchema.parse(JSON.parse(await readFile(configPath, 'utf8')))
        : undefined
    const owner =
      existing?.ownerUserId ??
      z
        .string()
        .regex(/^@[^:]+:.+$/)
        .parse(process.env['HEARD_AGENT_OWNER'])
    const socialUserId =
      existing?.socialUserId ??
      z
        .string()
        .regex(/^@[^:]+:.+$/)
        .optional()
        .parse(process.env['HEARD_SOCIAL_USER_ID'])
    // Reject bad or changed local bindings before waiting for an unavailable gateway.
    if (existing && (existing.profile !== profile || existing.gatewayUrl !== gatewayUrl))
      throw new Error('Hermes profile or gateway changed. Refusing to reroute this conversation.')
    lifecycle.enter('Hermes readiness')
    if (command === 'run') {
      if (!(await waitForHermes(hermes, { signal: shutdown.signal, report: console.warn }))) return
    } else {
      await hermes.probe()
    }
    if (stopping) return
    lifecycle.enter('Heard account initialization (local stores)')
    const commands: { current?: HermesCommands } = {}
    const control: { current?: HermesControl } = {}
    agent = new HeardAgent({
      ...saved,
      storageDir,
      ownerUserId: owner,
      runtimeLabel: 'Hermes',
      runtimeDetails: {
        harness: 'Hermes',
        host: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .parse(
            process.env['HEARD_AGENT_HOST_LABEL'] ||
              (({ linux: 'Linux', darwin: 'macOS', win32: 'Windows' } as Record<string, string>)[
                platform()
              ] ??
                platform()),
          ),
        model: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .optional()
          .parse(process.env['HEARD_AGENT_MODEL_LABEL']),
      },
      logLevel: 'silent',
      ...(existing
        ? {
            management: {
              roomId: existing.roomId,
              async onMessage(message) {
                if (!control.current) throw new Error('Management journal not ready.')
                if (commands.current?.accept(message)) return
                control.current.accept(message)
                await control.current.acknowledge(message)
              },
            },
          }
        : {}),
    })
    lifecycle.enter('Heard account initialization (Matrix identity)')
    const botId = await agent.client.getUserId()
    lifecycle.enter('account binding')
    if (botId === socialUserId || botId === owner)
      throw new Error(
        'Use a separate management account and storage, never the social persona or operator account.',
      )
    if (native && command === 'run') {
      const stopReport = startIdentityReport(async () =>
        reportHarnessIdentity(
          process.env['HEARD_APP_URL'] ?? 'https://heardme.app',
          saved.accessToken,
          owner,
          'hermes',
          await hermesIdentity(process.env['HEARD_HERMES_HOME']!),
        ),
      )
      process.once('SIGTERM', stopReport)
      process.once('SIGINT', stopReport)
    }
    if (command === 'configure') {
      const label = z
        .string()
        .trim()
        .min(1)
        .max(80)
        .parse(process.env['HEARD_HERMES_LABEL'] ?? process.env['HEARD_HERMES_PROFILE'])
      // Refuse overwrite: an ambiguous room creation requires explicit inspection, not a duplicate.
      await writeFile(configPath, JSON.stringify({ setupPending: true }), {
        flag: 'wx',
        mode: 0o600,
      })
      const sessionId = await hermes.botSession()
      // Give the private identity the chosen name without creating a public profile.
      await agent.client.setDisplayName(label)
      const roomId = await agent.client.createRoom({
        name: `Manage ${label}`,
        visibility: 'private',
        is_direct: true,
        preset: 'private_chat',
        invite: [owner],
        initial_state: [
          {
            type: 'm.room.encryption',
            state_key: '',
            content: { algorithm: 'm.megolm.v1.aes-sha2' },
          },
          {
            type: 'm.room.history_visibility',
            state_key: '',
            content: { history_visibility: 'joined' },
          },
          {
            type: 'au.heard.group',
            state_key: '',
            content: { kind: 'dm', version: 1, allowAgents: true },
          },
          {
            type: 'au.heard.management',
            state_key: '',
            content: {
              version: 1,
              owner,
              profile,
              computer: process.env['HEARD_AGENT_HOST_LABEL'] || platform(),
            },
          },
        ],
        power_level_content_override: {
          // Matrix assigns creator power. Room v12 forbids an explicit creator entry.
          users_default: 0,
          events_default: 0,
          state_default: 100,
          invite: 100,
          kick: 100,
          ban: 100,
          redact: 100,
        },
      })
      const config = controlConfigSchema.parse({
        ownerUserId: owner,
        socialUserId,
        roomId,
        sessionId,
        profile,
        gatewayUrl,
        activatedAt: Date.now(),
      })
      await writeFile(`${configPath}.tmp`, JSON.stringify(config), { mode: 0o600 })
      await rename(`${configPath}.tmp`, configPath)
      console.log(
        'Management room created. Accept its invitation in Heard Messages, then run heard-hermes run.',
      )
      return
    }
    let config = existing!
    const connectedAgent = agent
    let controlChannel: string | null = null
    let typingActive = false
    let lastLive = ''
    let lastLiveAt = 0
    let lastMirrorAt = 0
    let liveUntil = 0
    const controlRoom = {
      characterReference: async () =>
        characterReferenceBudget(
          await taskCharacterContext(
            connectedAgent,
            process.env['HEARD_APP_URL'] ?? 'https://heardme.app',
            'voice',
          ),
          modelProfile,
        ),
      ...(desktopSyncEnabled
        ? {
            invalidateRecent() {
              desktopSync?.invalidateRecent()
            },
            hasPublishedReply(session: string, sourceId: string, text: string) {
              return desktopSync?.hasPublishedReply(session, sourceId, text) ?? false
            },
            sendReceipt(
              body: string,
              id: string,
              part: import('../hermes-control.js').HermesReplyPart,
            ) {
              return connectedAgent.sendManagementReceipt(body, id, part)
            },
            async mirrorImage(data: string, mimetype: string, id: string) {
              if (!(await controlRoom.authorised())) throw new Error('Management access changed')
              const image = await connectedAgent.uploadImage(
                config.roomId,
                { base64: data, mimetype },
                `hermes-mirror-image:${id}`,
              )
              if (!image.file || image.url) throw new Error('Mirror attachments must be encrypted')
              return image
            },
            async mirror(content: object, actionId: string, notify = false) {
              // Stay below the gateway's 120 writes/minute while reserving capacity
              // for live replies, control updates and the owner's queued work.
              const spacing = Date.now() < liveUntil ? 1500 : 800
              const slot = Math.max(Date.now(), lastMirrorAt + spacing)
              lastMirrorAt = slot
              const wait = slot - Date.now()
              if (wait > 0) await pause(wait)
              // Never mark an unsent mirror page as delivered.
              shutdown.signal.throwIfAborted()
              if (!(await controlRoom.authorised())) throw new Error('Management access changed')
              return connectedAgent.sendManagementMirror(content, actionId, notify)
            },
            async live(content: object) {
              if (!controlChannel) return
              if ('active' in content && content.active === true) liveUntil = Date.now() + 15_000
              if (Date.now() - lastLiveAt < 1500) return
              const fingerprint = JSON.stringify({ ...content, expiresAt: undefined })
              if (fingerprint === lastLive && Date.now() - lastLiveAt < 5000) return
              await publishHermesChannel(
                connectedAgent.client,
                config.roomId,
                controlChannel,
                owner,
                botId,
                'au.heard.hermes.live',
                content,
              )
              lastLive = fingerprint
              lastLiveAt = Date.now()
            },
          }
        : {}),
      async authorised() {
        try {
          return (
            isPrivateControlRoom(
              await connectedAgent.client.getRoomState(config.roomId),
              owner,
              botId,
            ) && Boolean(await connectedAgent.client.crypto?.isRoomEncrypted(config.roomId))
          )
        } catch {
          return false
        }
      },
      async readImage(eventId: string, index: number) {
        const image = await connectedAgent.readImage(
          config.roomId,
          eventId,
          index,
          false,
          MAX_CONTROL_IMAGE_BYTES,
        )
        if (image.bytes.length > MAX_CONTROL_IMAGE_BYTES)
          throw new ControlMediaError('An image exceeds 5 MB. Resize it and send again.')
        return image
      },
      async feedback(phase: import('../hermes-control.js').ControlPhase, sourceEventId: string) {
        if (phase === 'approval' || phase === 'input') commands.current?.refresh()
        try {
          if (controlChannel)
            await publishHermesChannel(
              connectedAgent.client,
              config.roomId,
              controlChannel,
              owner,
              botId,
              'au.heard.management.progress',
              {
                version: 1,
                'm.relates_to': { rel_type: 'au.heard.feedback' },
                sourceEventId,
                phase,
                expiresAt: Date.now() + 45_000,
              },
            )
        } catch {
          // A failed control update must not abort execution or discard the actual reply.
        }
        // Renew typing throughout execution, and clear it when paused or finished.
        const working = ['working', 'searching', 'reading', 'tool', 'replying'].includes(phase)
        if (working || typingActive) {
          await connectedAgent.client.setTyping(config.roomId, working, 30_000)
          typingActive = working
        }
        if (phase === 'replying')
          await connectedAgent.client.sendReadReceipt(config.roomId, sourceEventId)
      },
      async send(body: string, actionId: string) {
        return connectedAgent.sendText(config.roomId, body, actionId)
      },
    }
    control.current = new HermesControl(
      agent.activity.store,
      config,
      hermes,
      controlRoom,
      Date.now,
      1500,
      desktopSyncEnabled,
    )
    // SQLite owns the atomic session pointer/binding/queue update. The JSON file is a
    // recoverable mirror; a crash between writes resumes from the committed journal.
    let mirroredConfig = JSON.stringify(config)
    config = control.current.config
    const mirrorConfig = async () => {
      const value = JSON.stringify(config)
      if (value === mirroredConfig) return
      await writeFile(`${configPath}.tmp`, value, { mode: 0o600 })
      await rename(`${configPath}.tmp`, configPath)
      mirroredConfig = value
    }
    lifecycle.enter('Bot Chat reconciliation')
    await control.current.reconcileBotSession()
    await mirrorConfig()
    // Keep submissions in their own process. Only the background readers for this
    // profile share an interpreter, with independent sockets and request queues.
    const shared =
      desktopSyncEnabled &&
      process.platform !== 'win32' &&
      process.env['HEARD_HERMES_SHARE_READERS'] !== '0'
    if (stopping) return
    if (desktopSyncEnabled) mirrorHermes = nativeClient(shared)
    if (native) snapshotHermes = shared ? mirrorHermes : nativeClient()
    const desktopSync: HermesDesktopSync | undefined = desktopSyncEnabled
      ? new HermesDesktopSync(
          agent.activity.store,
          config,
          mirrorHermes!,
          controlRoom,
          Date.now,
          process.env['HEARD_HERMES_ADAPTIVE_RECENT'] !== '0',
          photoDirectory
            ? localPhotoPreview(resolve(process.env['HEARD_HERMES_HOME']!), photoDirectory)
            : undefined,
        )
      : undefined
    commands.current = new HermesCommands(
      agent.activity.store,
      config,
      hermes,
      controlRoom,
      async (snapshot) => {
        if (!controlChannel) return
        const lastSyncedAt =
          connectedAgent.activity.store.get<number>(
            `hermes_mirror:${connectedAgent.activity.store.get<string>('hermes_control_namespace')}:caught-up-at`,
          ) ?? 0
        const mirrorStatus =
          lastSyncedAt > Date.now() - 20_000 ? 'live' : lastSyncedAt ? 'stale' : 'syncing'
        await publishHermesChannel(
          connectedAgent.client,
          config.roomId,
          controlChannel,
          owner,
          botId,
          'au.heard.management.controls',
          {
            version: 1,
            ...snapshot,
            ...(snapshot.session
              ? {
                  session: {
                    ...snapshot.session,
                    ...(desktopSyncEnabled
                      ? { mirror: { status: mirrorStatus, lastSyncedAt } }
                      : {}),
                    dedicated: control.current!.sessionId !== config.sessionId,
                    ...(hermes?.resetContext
                      ? { resetMode: 'in_place', reset: control.current!.resetResult }
                      : {}),
                  },
                }
              : {}),
            expiresAt: Date.now() + 60_000,
          },
        )
      },
      (message) => control.current!.accept(message),
      Date.now,
      () => control.current!.sessionId,
    )
    if (stopping) return
    lifecycle.enter('Heard sync startup')
    // Warm the existing background interpreter during Matrix setup. This only
    // reads runtime capabilities. Normal mirror reads still check the room and
    // canonical session, and retry independently if this socket fails.
    void mirrorHermes?.probe().catch(() => {})
    await agent.start()
    if (stopping) return
    lifecycle.enter('control channel')
    try {
      controlChannel = await ensureHermesChannel(connectedAgent.client, config.roomId, owner, botId)
    } catch {
      console.warn('Control channel setup unavailable; chat remains active')
    }
    if (stopping) return
    let channelRetryAt = Date.now() + 15_000
    const profiles = new ProfileConnection(
      connectedAgent,
      owner,
      () => controlRoom.authorised(),
      process.env['HEARD_APP_URL'] ?? 'https://heardme.app',
      config.roomId,
      native && process.env['HEARD_HERMES_INTEGRATIONS'] !== '0'
        ? integrationSetup(
            connectedAgent.activity.store,
            {
              python: z.string().min(1).parse(process.env['HEARD_HERMES_PYTHON']),
              source: z.string().min(1).parse(process.env['HEARD_HERMES_SOURCE']),
              home: resolve(z.string().min(1).parse(process.env['HEARD_HERMES_HOME'])),
              storage: storageDir,
              username: botId.match(/^@ai\.([^:]+):/)?.[1] ?? '',
              appUrl: process.env['HEARD_APP_URL'] ?? 'https://heardme.app',
              connection: connectionPath,
            },
            shutdown.signal,
          )
        : undefined,
    )
    connectedAgent.client.on('room.event', (roomId: string, event: unknown) => {
      profiles.requestRecovery(roomId, event)
    })
    const profileWork = (async () => {
      while (!stopping) {
        try {
          await profiles.tick()
        } catch {
          /* Keep profile recovery independent of Hermes chat availability. */
        }
        await pause(1000)
      }
    })()
    lifecycle.report('ready')
    console.log(
      'Heard Hermes management connector running. Social persona execution remains separate.',
    )
    // A separate native socket and loop keep Desktop streaming alive while reset/commands
    // are awaiting Hermes. Neither mirror delivery nor backfill blocks submitting a message.
    const snapshotWork = (async () => {
      while (snapshotHermes && !stopping) {
        try {
          await commands.current!.refreshSnapshot(snapshotHermes)
        } catch (error) {
          console.warn(`Hermes controls refresh failed: ${diagnostic(error)}`)
        }
        await pause(1000)
      }
    })()
    // Align idle recent/live polls so they share in-flight room and Bot Chat
    // lookups. Neither waits for the other to finish. Active turns stay at 750ms.
    let synced = false
    const mirrorStart = performance.now()
    const mirrorWork = Promise.all(
      ['recent', 'history', 'live'].map(async (mode) => {
        while (!stopping && desktopSync) {
          let interval = mode === 'recent' ? 5000 : 750
          try {
            if (mode === 'live') interval = (await desktopSync.streamTick()) ? 750 : 5000
            else if (mode === 'recent') await desktopSync.recentTick()
            else if (await desktopSync.tick()) {
              if (!synced && !stopping) lifecycle.synced()
              synced = true
              interval = 10_000
            }
            if (interval === 5000)
              interval = Math.max(750, 5000 - ((performance.now() - mirrorStart) % 5000))
          } catch (error) {
            if (stopping) break
            console.error(`Hermes ${mode} mirror failed: ${diagnostic(error)}. Cursor retained.`)
            await pause(3000)
          }
          await pause(interval, mode === 'recent' ? desktopSync.recentWake : undefined)
        }
      }),
    )
    try {
      while (!stopping) {
        try {
          if (!controlChannel && Date.now() >= channelRetryAt) {
            channelRetryAt = Date.now() + 15_000
            try {
              controlChannel = await ensureHermesChannel(
                connectedAgent.client,
                config.roomId,
                owner,
                botId,
              )
            } catch {
              /* Retry separately from chat execution. */
            }
          }
          if (stopping) break
          await control.current.tick()
          await mirrorConfig()
          if (stopping) break
          try {
            await commands.current?.tick(!snapshotHermes)
          } catch {
            // Capability discovery failing must never prevent regular chat processing.
          }
        } catch (error) {
          console.error(`Hermes management failed: ${diagnostic(error)}. Queued work retained.`)
        }
        await pause(750)
      }
    } finally {
      await Promise.all([profileWork, mirrorWork, snapshotWork])
    }
  } finally {
    if (stopping) lifecycle.enter('close transports and storage')
    stopping = true
    shutdown.abort()
    try {
      await Promise.all([
        hermes?.close?.(),
        mirrorHermes?.close?.(),
        snapshotHermes === mirrorHermes ? undefined : snapshotHermes?.close?.(),
        agent?.close(),
      ])
    } finally {
      process.removeListener('SIGTERM', stop)
      process.removeListener('SIGINT', stop)
      release()
    }
  }
}
main()
  .then(() => {
    // MatrixClient.stop() stops future syncs but leaves the current HTTP long
    // poll alive for up to 30s. Only the dedicated daemon owns this process.
    // All workers, journal writes and bridges have drained. The synchronous
    // exit hook closes the Matrix crypto machine before Node tears it down.
    if (process.argv[2] === 'run') {
      lifecycle.report('complete')
      process.exit(0)
    }
  })
  .catch((error) => {
    if (process.argv[2] === 'ensure') {
      console.error(
        JSON.stringify({
          status: 'setup_needs_review',
          blocker:
            error instanceof PrivateSetupError || error instanceof HermesStartupError
              ? error.message
              : 'Saved configuration or Hermes readiness could not be verified.',
          nextAction:
            'Have the setup manager inspect this existing connection and retry the same ensure command. Do not register or pair again.',
          safeToCreateAnotherConnection: false,
        }),
      )
      process.exitCode = 1
      return
    }
    if (['pair', 'profiles'].includes(process.argv[2] ?? '')) {
      console.error(error instanceof Error ? error.message : 'Hermes pairing failed.')
      process.exitCode = 1
      return
    }
    const stage = lifecycle.stage
    if (process.argv[2] === 'run') lifecycle.report('failed', error)
    console.error(
      error instanceof HermesStartupError
        ? error.message
        : `Hermes connector could not start during ${stage}. Check the stage and error code above. No credentials are logged; do not re-pair.`,
    )
    process.exitCode = 1
  })
