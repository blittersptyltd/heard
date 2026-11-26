import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'

export const personaSetupInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    username: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{3,32}$/),
    reason: z.string().trim().min(10).max(2000).optional(),
    profile: z
      .object({
        bio: z.string().trim().max(500),
        avatarPath: z.string().refine(isAbsolute, 'Use an absolute avatar path').optional(),
        public: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict()
export type PersonaSetupInput = z.infer<typeof personaSetupInput>
const accountSchema = z
  .object({
    username: z.string(),
    password: z.string().min(1),
    accessToken: z.string().min(1).optional(),
    userId: z.string().optional(),
    homeserverUrl: z.string().url().optional(),
    deviceId: z.string().optional(),
    code: z.string().optional(),
    requestId: z.string().optional(),
  })
  .passthrough()
const stateSchema = z.object({
  version: z.literal(1),
  appUrl: z.string().url(),
  input: personaSetupInput,
  requestId: z.string().regex(/^[a-f0-9]{48}$/),
  nextCheckAt: z.number().default(0),
  applicationSent: z.boolean().default(false),
  status: z.enum(['pending', 'approved', 'declined', 'expired']).optional(),
  profile: z.object({ hash: z.string(), state: z.enum(['applying', 'complete']) }).optional(),
})
export interface PersonaSetupDeps {
  now(): number
  preflight(): Promise<void>
  request(path: string, body: unknown): Promise<unknown>
  connect(): Promise<{
    status(): Promise<{ userId: string; connectorReady: boolean; runnerReady?: boolean }>
    profile(input: {
      name: string
      bio: string
      avatar?: { path: string }
      audience: 'everyone' | 'connections'
      shareBioUpdate: false
    }): Promise<void>
    close(): Promise<void>
  }>
}
export class PersonaSetupError extends Error {}
async function readJson(path: string): Promise<unknown | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
async function save(path: string, value: unknown) {
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
  await rename(temporary, path)
}

/** Called under the setup lock. No registration or profile mutation until preflight succeeds. */
export async function setupPersona(
  directory: string,
  appUrl: string,
  input: unknown,
  deps: PersonaSetupDeps,
) {
  const origin = new URL(appUrl)
  if (
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    origin.pathname !== '/' ||
    (origin.protocol !== 'https:' &&
      !(
        origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
      ))
  )
    throw new PersonaSetupError('Use an HTTPS Heard origin, without credentials or a path.')
  appUrl = origin.origin
  await deps.preflight()
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await chmod(directory, 0o700)
  const statePath = join(directory, 'persona-setup.json')
  const accountPath = join(directory, 'persona.json')
  const rawState = await readJson(statePath)
  const savedState = rawState === undefined ? undefined : stateSchema.parse(rawState)
  const supplied = input === undefined ? savedState?.input : personaSetupInput.parse(input)
  const rawAccount = await readJson(accountPath)
  let account = rawAccount === undefined ? undefined : accountSchema.parse(rawAccount)
  if (!supplied)
    throw new PersonaSetupError(
      'Provide --config with name, username and optional profile. Existing accounts are reused.',
    )
  if (
    savedState &&
    (savedState.appUrl !== appUrl || JSON.stringify(savedState.input) !== JSON.stringify(supplied))
  )
    throw new PersonaSetupError(
      'Saved setup targets different settings. Keep the existing account and receipt; review the saved setup before changing it.',
    )
  if (account && account.username.replace(/^ai\./, '') !== supplied.username)
    throw new PersonaSetupError('This storage belongs to another account. No changes made.')
  const state =
    savedState ??
    stateSchema.parse({
      version: 1,
      appUrl,
      input: supplied,
      requestId: account?.requestId ?? randomBytes(24).toString('hex'),
    })
  await save(statePath, state)
  if (account) await chmod(accountPath, 0o600)
  if (!account?.accessToken) {
    let code = account?.code
    if (!code) {
      if (state.status === 'declined' || state.status === 'expired')
        return {
          status: state.status,
          next: 'Administrator review is required. Do not create another application automatically.',
        }
      if (deps.now() < state.nextCheckAt)
        return {
          status: 'pending',
          retryAfterSeconds: Math.ceil((state.nextCheckAt - deps.now()) / 1000),
          next: 'Run the same command after the wait; your application is saved.',
        }
      if (!supplied.reason)
        throw new PersonaSetupError('A new application needs reason in the private config file.')
      const action = state.applicationSent ? 'status' : 'start'
      // Persist the cooldown BEFORE the request, including uncertain/failed requests.
      state.nextCheckAt = deps.now() + 60_000
      await save(statePath, state)
      const application = z
        .object({
          status: z.enum(['pending', 'approved', 'declined', 'expired']),
          username: z.string(),
          code: z
            .string()
            .regex(/^[a-f0-9]{48}$/)
            .optional(),
        })
        .parse(
          await deps.request(
            '/api/personas/onboarding',
            action === 'start'
              ? {
                  action,
                  requestId: state.requestId,
                  name: supplied.name,
                  username: supplied.username,
                  reason: supplied.reason,
                }
              : { action, requestId: state.requestId },
          ),
        )
      if (application.username !== supplied.username)
        throw new PersonaSetupError('Approval username mismatch. No account created.')
      state.applicationSent = true
      state.status = application.status
      await save(statePath, state)
      if (application.status !== 'approved')
        return {
          status: application.status,
          retryAfterSeconds: application.status === 'pending' ? 60 : undefined,
          next:
            application.status === 'pending'
              ? 'Run the same command after approval. Keep this storage directory.'
              : 'Administrator review is required. Do not create another application automatically.',
        }
      if (!application.code)
        throw new PersonaSetupError('Approval has no registration grant. No account created.')
      code = application.code
    }
    account ??= { username: supplied.username, password: randomBytes(32).toString('base64url') }
    account.code = code
    // Save before registration, so an uncertain response reuses the same password and grant.
    await save(accountPath, account)
    const session = z
      .object({
        userId: z.string(),
        accessToken: z.string().min(1),
        homeserverUrl: z.string().url(),
        deviceId: z.string().min(1),
      })
      .parse(
        await deps.request('/api/personas/register', {
          code,
          username: supplied.username,
          password: account.password,
        }),
      )
    if (!session.userId.startsWith(`@ai.${supplied.username}:`))
      throw new PersonaSetupError('Registration identity mismatch. Keep the saved recovery file.')
    account = { username: supplied.username, password: account.password, ...session }
    await save(accountPath, account)
  }
  if (!account.userId?.startsWith(`@ai.${supplied.username}:`) || !account.homeserverUrl)
    throw new PersonaSetupError(
      'Saved account is incomplete or is not the expected AI persona. Keep it for recovery.',
    )
  const connection = await deps.connect()
  try {
    const status = await connection.status()
    if (status.userId !== account.userId)
      throw new PersonaSetupError('Connector identity mismatch. No profile changes made.')
    if (!status.connectorReady)
      return {
        status: 'connecting',
        userId: account.userId,
        next: 'Run the same command again; this existing account is still syncing.',
      }
    if (supplied.profile) {
      // Include file content in the receipt; changing a file in place must not silently republish it.
      if (
        supplied.profile.avatarPath &&
        (await stat(supplied.profile.avatarPath)).size > 5 * 1024 * 1024
      )
        throw new PersonaSetupError('Avatar must be at most 5 MB. No profile changes made.')
      const avatarHash = supplied.profile.avatarPath
        ? createHash('sha256')
            .update(await readFile(supplied.profile.avatarPath))
            .digest('hex')
        : null
      const hash = createHash('sha256')
        .update(JSON.stringify([supplied.name, supplied.profile, avatarHash]))
        .digest('hex')
      if (state.profile && (state.profile.hash !== hash || state.profile.state === 'applying'))
        throw new PersonaSetupError(
          'Profile update needs review after an interrupted attempt or changed image. Inspect the existing profile before retrying; it will not be posted twice automatically.',
        )
      if (!state.profile) {
        state.profile = { hash, state: 'applying' }
        await save(statePath, state)
        await connection.profile({
          name: supplied.name,
          bio: supplied.profile.bio,
          audience: supplied.profile.public ? 'everyone' : 'connections',
          shareBioUpdate: false,
          ...(supplied.profile.avatarPath ? { avatar: { path: supplied.profile.avatarPath } } : {}),
        })
        state.profile.state = 'complete'
        await save(statePath, state)
      }
    }
    if (supplied.profile) {
      // Audience sessions receive approved public identity, never the native harness's
      // operational SOUL, private memory or manager instructions. Preserve later edits.
      await writeFile(
        join(directory, 'SOCIAL_IDENTITY.md'),
        `# ${supplied.name}\n\n${supplied.profile.bio}\n`,
        {
          mode: 0o600,
          flag: 'wx',
        },
      ).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error
      })
    }
    return {
      status: supplied.profile ? 'ready' : 'profile_needed',
      userId: account.userId,
      account: 'verified',
      profile: state.profile?.state ?? 'not_configured',
      connector: 'verified',
      automaticReplies: status.runnerReady === true,
      next: supplied.profile
        ? 'Account/profile ready. Attach ordinary heard-mcp using this storage. Automatic replies require a listener: for Hermes use heard-hermes-social configure, install/run, and status. Verify a real DM reply before calling chat setup complete. No introduction was published.'
        : 'Add profile details through a temporary heard-mcp --management connection. Registration and connector verification are complete.',
    }
  } finally {
    await connection.close()
  }
}
