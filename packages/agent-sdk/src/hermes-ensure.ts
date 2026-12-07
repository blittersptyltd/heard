import { readFile, readdir, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { modelMode } from './hermes-model-profile.js'
import { z } from 'zod'
import { discoverHermesProfiles, pairHermes, readHermesConnection } from './hermes-pairing.js'
import { optionalJson, PrivateSetupError } from './hermes-registration.js'

export const directChatInput = z.object({
  socialUserId: z.string().regex(/^@ai\.(?!hm_)[^:]+:.+$/),
  owner: z.string().regex(/^@[^:]+:.+$/),
  name: z.string().trim().min(1).max(80),
})
const socialSchema = z.object({
  userId: z.string(),
  owner: z.string(),
  profile: z.string(),
  home: z.string(),
  source: z.string(),
  python: z.string(),
  modelMode: modelMode.optional(),
  appUrl: z.string().url(),
})
const accountSchema = z.object({
  userId: z.string(),
  accessToken: z.string().min(1),
  homeserverUrl: z.string().url(),
})

/** Exact saved identity only. Reads configuration, never personality, history or encryption keys. */
export async function directChatBinding(
  input: z.infer<typeof directChatInput>,
  root = join(homedir(), '.hermes'),
) {
  const candidates = []
  for (const profile of await discoverHermesProfiles(root)) {
    const storage = join(profile.home, 'heard', 'storage')
    const raw = await optionalJson(join(storage, 'hermes-social.json'))
    if (raw === undefined || (raw as { userId?: unknown }).userId !== input.socialUserId) continue
    const social = socialSchema.parse(raw)
    const account = accountSchema.parse(await optionalJson(join(storage, 'persona.json')))
    if (
      account.userId !== input.socialUserId ||
      social.owner !== input.owner ||
      social.profile !== profile.profile ||
      (await realpath(social.home)) !== profile.home
    )
      throw new PrivateSetupError(
        'Saved public identity, manager or Hermes profile does not match. No private setup was changed.',
      )
    candidates.push({ ...social, storage, account })
  }
  return candidates
}

export async function ensureDirectChat(
  raw: unknown,
  paths = { root: join(homedir(), '.hermes'), privateRoot: join(homedir(), '.heard', 'hermes') },
) {
  const input = directChatInput.parse(raw)
  const bindings = await directChatBinding(input, paths.root)
  if (bindings.length !== 1)
    return {
      status: bindings.length ? 'ambiguous_binding' : 'binding_not_found',
      candidates: bindings.map(({ profile, home, storage }) => ({ profile, home, storage })),
      nextAction:
        'Have the setup manager identify the exact saved public storage/profile. Do not register or pair another identity.',
      safeToCreateAnotherConnection: false,
    }
  const binding = bindings[0]!
  const homeserver = new URL(binding.account.homeserverUrl)
  if (homeserver.protocol !== 'https:' || homeserver.username || homeserver.password)
    throw new PrivateSetupError('Saved homeserver must use HTTPS without URL credentials.')
  const response = await fetch(new URL('/_matrix/client/v3/account/whoami', homeserver), {
    headers: { Authorization: `Bearer ${binding.account.accessToken}` },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  if (
    !response.ok ||
    ((await response.json()) as { user_id?: unknown }).user_id !== input.socialUserId
  )
    throw new PrivateSetupError(
      'Could not verify the existing public account. No registration attempted.',
    )
  const matches = []
  for (const entry of await readdir(paths.privateRoot, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    },
  )) {
    if (!entry.isDirectory()) continue
    const path = join(paths.privateRoot, entry.name, 'hermes-connection.json')
    if ((await optionalJson(path)) === undefined) continue
    const connection = await readHermesConnection(path)
    if ((await realpath(connection.home)) === (await realpath(binding.home)))
      matches.push({ path, connection })
  }
  if (matches.length > 1)
    return {
      status: 'ambiguous_private_connection',
      candidates: matches.map(({ path }) => path),
      nextAction: 'Inspect existing private connections; do not create another.',
      safeToCreateAnotherConnection: false,
    }
  const existing = matches[0]?.connection
  if (
    existing &&
    (existing.owner !== input.owner ||
      existing.profile !== binding.profile ||
      existing.appUrl !== binding.appUrl ||
      (existing.socialUserId && existing.socialUserId !== input.socialUserId))
  )
    throw new PrivateSetupError(
      'Existing private connection targets another manager or identity. Keep it unchanged for review.',
    )
  if (binding.appUrl !== (process.env['HEARD_APP_URL'] ?? 'https://heardme.app'))
    throw new PrivateSetupError('Set HEARD_APP_URL to the saved connector origin before resuming.')
  const sdk = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string
  }
  const status = (await optionalJson(join(binding.storage, 'hermes-social-status.json'))) as
    | { updatedAt?: number; runnerReady?: boolean; sdkVersion?: string; executable?: string }
    | undefined
  const result = await pairHermes(
    [
      ...(!existing?.modelMode && binding.modelMode ? ['--model-mode', binding.modelMode] : []),
      '--profile',
      binding.profile,
      '--home',
      binding.home,
      '--owner',
      input.owner,
      '--name',
      existing?.name ?? input.name,
      '--computer',
      existing?.computer ?? hostname(),
      '--source',
      binding.source,
      '--python',
      binding.python,
      '--social-user-id',
      input.socialUserId,
      '--storage',
      existing?.storage ??
        join(
          paths.privateRoot,
          createHash('sha256')
            .update(await realpath(binding.home))
            .digest('hex')
            .slice(0, 20),
        ),
    ],
    { quiet: true },
  )
  return {
    publicIdentity: input.socialUserId,
    owner: input.owner,
    profile: binding.profile,
    home: binding.home,
    publicStorage: binding.storage,
    sdkVersion: sdk.version,
    setupExecutable: fileURLToPath(new URL('./bin/heard-hermes.js', import.meta.url)),
    publicConnectorHeartbeatFresh: !!status?.updatedAt && Date.now() - status.updatedAt < 20_000,
    publicRunnerReady: status?.runnerReady ?? false,
    publicRuntimeSdkVersion: status?.sdkVersion ?? 'not_reported',
    publicRuntimeExecutable: status?.executable ?? 'not_reported',
    ...result,
    resume: {
      command: process.execPath,
      args: [
        fileURLToPath(new URL('./bin/heard-hermes.js', import.meta.url)),
        'ensure',
        '--social-user-id',
        input.socialUserId,
        '--owner',
        input.owner,
        '--name',
        input.name,
      ],
    },
    messagingVerified: false,
  }
}
