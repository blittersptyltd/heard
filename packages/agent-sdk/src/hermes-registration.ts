import { randomBytes } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { HermesConnection } from './hermes-pairing.js'

export class PrivateSetupError extends Error {}

export async function optionalJson(path: string): Promise<unknown | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}
async function save(path: string, value: unknown) {
  const tmp = `${path}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
  await rename(tmp, path)
}
export async function privateSetupRequest(appUrl: string, path: string, body: unknown) {
  const origin = new URL(appUrl)
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new PrivateSetupError('Private setup requires an HTTPS Heard origin.')
  const response = await fetch(new URL(path, origin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new PrivateSetupError(
      `Private setup request failed (${response.status}). Resume the same connection; no new request is needed.`,
    )
  return response.json() as Promise<unknown>
}
const receiptSchema = z.object({
  version: z.literal(1),
  username: z.string(),
  owner: z.string(),
  appUrl: z.string(),
  requestId: z.string().regex(/^[a-f0-9]{48}$/),
  nextCheckAt: z.number(),
  submitted: z.boolean(),
  status: z.enum(['pending', 'approved', 'declined', 'expired']).optional(),
})
const accountSchema = z
  .object({
    username: z.string(),
    password: z.string().min(1),
    code: z.string().optional(),
    userId: z.string().optional(),
    accessToken: z.string().min(1).optional(),
    homeserverUrl: z.string().url().optional(),
    deviceId: z.string().optional(),
  })
  .passthrough()

/** Separate private-chat recovery. Never invokes public profile setup or creates a second receipt. */
export async function registerPrivateHermes(
  connection: HermesConnection,
  deps = { now: Date.now, request: privateSetupRequest },
) {
  if (!/^hm_[a-f0-9]{20}$/.test(connection.username))
    throw new PrivateSetupError(
      'Private registration requires the reserved connector identity from the saved connection.',
    )
  const path = join(connection.storage, 'persona.json')
  const raw = await optionalJson(path)
  let account = raw === undefined ? undefined : accountSchema.parse(raw)
  const expected = `@ai.${connection.username}:${new URL(connection.appUrl).hostname}`
  if (
    account &&
    (account.username.replace(/^ai\./, '') !== connection.username ||
      (account.userId && account.userId !== expected))
  )
    throw new PrivateSetupError('Private storage identity mismatch. No account was changed.')
  if (account?.accessToken)
    return { status: 'private_identity_created' as const, userId: account.userId }
  if (!account?.code) {
    const receiptPath = join(connection.storage, 'hermes-registration.json')
    const previous = await optionalJson(receiptPath)
    const receipt =
      previous === undefined
        ? {
            version: 1 as const,
            username: connection.username,
            owner: connection.owner,
            appUrl: connection.appUrl,
            requestId: randomBytes(24).toString('hex'),
            nextCheckAt: 0,
            submitted: false,
            status: undefined as 'pending' | 'approved' | 'declined' | 'expired' | undefined,
          }
        : receiptSchema.parse(previous)
    if (
      receipt.username !== connection.username ||
      receipt.owner !== connection.owner ||
      receipt.appUrl !== connection.appUrl
    )
      throw new PrivateSetupError(
        'Saved private approval targets another connection. No changes made.',
      )
    const waiting = () => ({
      status:
        receipt.status === 'declined' || receipt.status === 'expired'
          ? receipt.status
          : 'awaiting_admin_approval',
      approvalBy: 'Heard operator',
      approvalUrl: new URL('/operator', connection.appUrl).href,
      applicationSubmitted: receipt.submitted,
      reference: connection.username,
      retryAfterSeconds: Math.max(0, Math.ceil((receipt.nextCheckAt - deps.now()) / 1000)),
      nextAction:
        'Review the private Direct Chat request in AI account requests, then resume this exact connection. Do not apply for another public persona.',
    })
    if (
      receipt.status === 'declined' ||
      receipt.status === 'expired' ||
      deps.now() < receipt.nextCheckAt
    )
      return waiting()
    receipt.nextCheckAt = deps.now() + 60_000
    await save(receiptPath, receipt)
    const result = z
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
          connection.appUrl,
          '/api/personas/onboarding',
          receipt.submitted
            ? {
                action: 'status',
                requestId: receipt.requestId,
              }
            : {
                action: 'start',
                requestId: receipt.requestId,
                username: connection.username,
                name: connection.name,
                reason: `PRIVATE DIRECT CHAT transport account, not a new public persona. Manager: ${connection.owner}. Existing public identity: ${connection.socialUserId ?? 'none'}. Hermes profile: ${connection.profile}. Computer: ${connection.computer}. This separate hm_ identity will only invite the named manager and connect to the selected Bot Chat. No public profile or posts will be created.`,
              },
        ),
      )
    if (result.username !== connection.username)
      throw new PrivateSetupError('Private approval username mismatch.')
    receipt.status = result.status
    receipt.submitted = true
    await save(receiptPath, receipt)
    if (result.status !== 'approved') return waiting()
    if (!result.code)
      throw new PrivateSetupError(
        'Private approval has no registration grant. Keep the saved receipt.',
      )
    account = {
      username: connection.username,
      password: account?.password ?? randomBytes(32).toString('base64url'),
      code: result.code,
    }
    await save(path, account)
  }
  const session = z
    .object({
      userId: z.string(),
      accessToken: z.string().min(1),
      homeserverUrl: z.string().url(),
      deviceId: z.string(),
    })
    .parse(
      await deps.request(connection.appUrl, '/api/personas/register', {
        username: connection.username,
        password: account.password,
        code: account.code,
      }),
    )
  if (session.userId !== expected)
    throw new PrivateSetupError(
      'Private registration returned another identity. Keep the saved credentials.',
    )
  await save(path, { username: connection.username, password: account.password, ...session })
  return { status: 'private_identity_created' as const, userId: session.userId }
}
