import { createHash, randomBytes } from 'node:crypto'
import {
  access,
  chmod,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  stat,
  writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { hermesModelProfile, modelMode } from './hermes-model-profile.js'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { HermesNativeClient } from './hermes-native-client.js'
import { controlConfigSchema } from './hermes-control.js'
import { acquireConnectorLock } from './connector-lock.js'
import { registerPrivateHermes } from './hermes-registration.js'

const identityFiles = ['config.yaml', '.env', 'SOUL.md', 'profile.yaml', 'auth.json', 'state.db']
async function exists(path: string) {
  try {
    await access(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}
async function isProfile(home: string) {
  for (const file of identityFiles) if (await exists(join(home, file))) return true
  return false
}

/** Matches Hermes profile identity markers; never reads credentials or infers a Telegram name. */
export async function discoverHermesProfiles(root = join(homedir(), '.hermes')) {
  const profiles: { profile: string; home: string }[] = []
  if (await isProfile(root)) profiles.push({ profile: 'default', home: await realpath(root) })
  const directory = join(root, 'profiles')
  if (await exists(directory)) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === 'default' || !entry.isDirectory()) continue
      const home = join(directory, entry.name)
      if (await isProfile(home)) profiles.push({ profile: entry.name, home: await realpath(home) })
    }
  }
  return profiles.sort((a, b) => a.profile.localeCompare(b.profile))
}

const connectionSchema = z.object({
  version: z.literal(1),
  profile: z.string().min(1).max(100),
  home: z.string().min(1),
  source: z.string().min(1),
  python: z.string().min(1),
  storage: z.string().min(1),
  owner: z.string().regex(/^@[^:]+:.+$/),
  name: z.string().trim().min(1).max(80),
  computer: z.string().trim().min(1).max(120),
  username: z.string().regex(/^[a-z0-9_]{3,32}$/),
  appUrl: z.string().url(),
  socialUserId: z
    .string()
    .regex(/^@ai\.(?!hm_)[^:]+:.+$/)
    .optional(),
  modelMode: modelMode.optional(),
  syncDesktopMessages: z.boolean().optional(),
})
export type HermesConnection = z.infer<typeof connectionSchema>

export async function readHermesConnection(path: string) {
  return connectionSchema.parse(JSON.parse(await readFile(resolve(path), 'utf8')))
}

/** Only connector configuration is restored; inherited social credentials cannot leak into pairing. */
export function connectionEnvironment(connection: HermesConnection, base = process.env) {
  const env = Object.fromEntries(Object.entries(base).filter(([key]) => !key.startsWith('HEARD_')))
  return {
    ...env,
    HEARD_APP_URL: connection.appUrl,
    HEARD_AGENT_STORAGE: connection.storage,
    HEARD_AGENT_OWNER: connection.owner,
    HEARD_AGENT_HOST_LABEL: connection.computer,
    HEARD_USERNAME: connection.username,
    HEARD_HERMES_TRANSPORT: 'native',
    HEARD_HERMES_PROFILE: connection.profile,
    HEARD_HERMES_MODEL_MODE: connection.modelMode ?? 'auto',
    HEARD_HERMES_HOME: connection.home,
    HEARD_HERMES_SOURCE: connection.source,
    HEARD_HERMES_PYTHON: connection.python,
    HEARD_HERMES_LABEL: connection.name,
    ...(connection.socialUserId ? { HEARD_SOCIAL_USER_ID: connection.socialUserId } : {}),
    ...(typeof connection.syncDesktopMessages === 'boolean'
      ? { HEARD_HERMES_DESKTOP_SYNC: connection.syncDesktopMessages ? '1' : '0' }
      : {}),
  }
}

export async function validateExistingBinding(connection: HermesConnection) {
  const path = join(connection.storage, 'hermes-control.json')
  if (!(await exists(path))) return false
  const value = JSON.parse(await readFile(path, 'utf8'))
  if (value.setupPending)
    throw new Error(
      'Pairing was interrupted. Inspect the existing invitation and hermes-control.json before retrying; no new room was created.',
    )
  const bound = controlConfigSchema.parse(value)
  if (
    bound.ownerUserId !== connection.owner ||
    bound.profile !== connection.profile ||
    bound.gatewayUrl !== pathToFileURL(connection.home).href
  ) {
    throw new Error(
      'This storage is already bound to a different manager or Hermes profile. Nothing was changed.',
    )
  }
  return true
}

function runBin(bin: string, args: string[], env: NodeJS.ProcessEnv, quiet = false) {
  return new Promise<void>((accept, reject) => {
    const child = spawn(
      process.execPath,
      [join(dirname(fileURLToPath(import.meta.url)), 'bin', bin + '.js'), ...args],
      { env, stdio: quiet ? 'ignore' : 'inherit' },
    )
    child.on('error', reject)
    child.on('exit', (code) =>
      code === 0
        ? accept()
        : reject(
            new Error(
              `${bin} did not complete. Keep the connection files and retry after resolving the reported error.`,
            ),
          ),
    )
  })
}

export async function pairHermes(args: string[], options: { quiet?: boolean } = {}) {
  const { values } = parseArgs({
    args,
    options: Object.fromEntries(
      [
        'profile',
        'root',
        'home',
        'source',
        'python',
        'owner',
        'name',
        'computer',
        'storage',
        'social-user-id',
        'model-mode',
      ].map((key) => [key, { type: 'string' as const }]),
    ),
  })
  for (const key of ['profile', 'owner', 'name', 'computer']) {
    if (values[key]) values[key] = values[key]!.trim()
  }
  const profile = values.profile
  if (!profile || !values.owner || !values.name || !values.computer) {
    throw new Error(
      'Choose a profile explicitly: heard-hermes profiles, then heard-hermes pair --profile <profile> --owner <Heard handle> --name <chat name> --computer <computer name>. Use --source and --python for a custom Hermes installation.',
    )
  }
  let home: string
  if (values.home) {
    home = await realpath(values.home)
    if (!(await isProfile(home)))
      throw new Error('The selected home has no Hermes profile identity files.')
  } else {
    const found = (await discoverHermesProfiles(values.root)).find(
      (item) => item.profile === profile,
    )
    if (!found)
      throw new Error(
        'Profile not found. Run heard-hermes profiles on the intended computer, or supply its exact --home. No default profile was selected.',
      )
    home = found.home
  }
  const storage = resolve(
    values.storage ??
      process.env['HEARD_AGENT_STORAGE'] ??
      join(
        homedir(),
        '.heard',
        'hermes',
        createHash('sha256').update(home).digest('hex').slice(0, 20),
      ),
  )
  await mkdir(storage, { recursive: true, mode: 0o700 })
  const release = acquireConnectorLock(storage, 'pairing.lock')
  try {
    const configPath = join(storage, 'hermes-connection.json')
    let connection: HermesConnection
    if (await exists(configPath)) {
      connection = await readHermesConnection(configPath)
      if (
        connection.home !== home ||
        connection.profile !== profile ||
        connection.owner !== values.owner ||
        connection.storage !== storage ||
        connection.name !== values.name ||
        connection.computer !== values.computer ||
        (values['social-user-id'] &&
          connection.socialUserId &&
          values['social-user-id'] !== connection.socialUserId) ||
        (values.source && (await realpath(values.source)) !== connection.source) ||
        (values.python && resolve(values.python) !== connection.python)
      ) {
        throw new Error(
          'The saved connection differs from these choices. Use its existing configuration; pairing never overwrites or reroutes it.',
        )
      }
    } else {
      // Existing registrations/bindings must be resumed through their original configuration.
      if (
        (await exists(join(storage, 'persona.json'))) ||
        (await exists(join(storage, 'hermes-control.json')))
      ) {
        throw new Error(
          'Existing Heard storage found. Resume its original connector configuration instead of pairing again.',
        )
      }
      const explicitSource = values.source ?? process.env['HEARD_HERMES_SOURCE']
      const candidates = explicitSource
        ? [explicitSource]
        : [join(homedir(), '.hermes', 'hermes-agent'), join(homedir(), 'hermes-agent')]
      let source: string | undefined
      for (const candidate of candidates) {
        if (await exists(join(candidate, 'hermes_cli'))) {
          source = await realpath(candidate)
          break
        }
      }
      if (!source)
        throw new Error(
          'Hermes source not found. Pass --source with the installed Hermes source directory.',
        )
      // Do not resolve a venv Python symlink: Python needs that path to locate its venv.
      const python = resolve(
        values.python ??
          process.env['HEARD_HERMES_PYTHON'] ??
          join(source, '.venv', 'bin', 'python'),
      )
      await access(python)
      connection = connectionSchema.parse({
        version: 1,
        profile,
        home,
        source,
        python,
        storage,
        owner: values.owner,
        name: values.name,
        computer: values.computer,
        username: 'hm_' + randomBytes(10).toString('hex'),
        appUrl: process.env['HEARD_APP_URL'] ?? 'https://heardme.app',
        socialUserId: values['social-user-id'],
      })
    }
    if (!(await stat(connection.source)).isDirectory())
      throw new Error('Hermes source must be a directory.')
    const selectedMode = modelMode.optional().parse(values['model-mode'])
    const selectedProfile = await hermesModelProfile(home, selectedMode ?? connection.modelMode)
    const modeChanged = selectedMode !== undefined && selectedMode !== connection.modelMode
    if (modeChanged) connection.modelMode = selectedMode
    const bound = await validateExistingBinding(connection)
    if (!options.quiet)
      console.log(
        `Private chat: ${connection.name}\nComputer: ${connection.computer}\nHermes profile: ${connection.profile}\nProfile home: ${connection.home}\nConnector model profile: ${selectedProfile}`,
      )
    const client = new HermesNativeClient(connection)
    try {
      await client.probe()
      await client.botSession()
    } finally {
      await client.close()
    }
    await mkdir(storage, { recursive: true, mode: 0o700 })
    await chmod(storage, 0o700)
    if (!(await exists(configPath))) {
      await writeFile(configPath, JSON.stringify(connection, null, 2) + '\n', {
        flag: 'wx',
        mode: 0o600,
      })
    } else if (modeChanged || (!bound && values['social-user-id'] && !connection.socialUserId)) {
      connection = connectionSchema.parse({
        ...connection,
        socialUserId: connection.socialUserId ?? (!bound ? values['social-user-id'] : undefined),
      })
      await writeFile(`${configPath}.tmp`, JSON.stringify(connection, null, 2) + '\n', {
        mode: 0o600,
      })
      await rename(`${configPath}.tmp`, configPath)
    }
    if (!bound) {
      const unlock = acquireConnectorLock(storage)
      let registration
      try {
        registration = await registerPrivateHermes(connection)
      } finally {
        unlock()
      }
      if (registration.status !== 'private_identity_created') {
        const result = {
          ...registration,
          modelProfile: selectedProfile,
          connectionFile: configPath,
          safeToResume: true,
          safeToCreateAnotherConnection: false,
        }
        if (!options.quiet) console.log(JSON.stringify(result))
        return result
      }
      const env = connectionEnvironment(connection)
      await runBin('heard-hermes', ['configure'], env, options.quiet)
    }
    const quotedPath = "'" + configPath.replaceAll("'", "'\\''") + "'"
    if (!options.quiet)
      console.log(
        `Connection ${bound ? 'already paired' : 'prepared'}. Accept the invitation in Heard Messages, then keep this running on ${connection.computer}:\nheard-hermes run --connection ${quotedPath}\nPairing is verified only after the chat shows Online and a test reply arrives.`,
      )
    const control = controlConfigSchema.parse(
      JSON.parse(await readFile(join(storage, 'hermes-control.json'), 'utf8')),
    )
    return {
      status: 'invitation_created',
      modelProfile: selectedProfile,
      connectionFile: configPath,
      roomId: control.roomId,
      invitationUrl: new URL(`/messages/${encodeURIComponent(control.roomId)}`, connection.appUrl)
        .href,
      safeToResume: true,
      safeToCreateAnotherConnection: false,
      nextAction:
        'Accept the invitation in Heard, run the saved connector, then verify a real Bot Chat reply. An invitation alone is not a connected chat.',
    }
  } finally {
    release()
  }
}
