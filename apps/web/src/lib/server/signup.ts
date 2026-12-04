import 'server-only'
import { createHash } from 'node:crypto'
import type { RegisterResult } from './homeserver-admin'

export interface RateLimit {
  max: number
  windowMs: number
}

export const SIGNUP_RATE_LIMIT: RateLimit = { max: 10, windowMs: 15 * 60 * 1000 }

export type SignupOutcome =
  | { status: 201; userId: string }
  | { status: 400; error: 'invalid_input' }
  | { status: 403; error: 'invalid_invite' }
  | { status: 409; error: 'username_taken' }
  | { status: 429; error: 'rate_limited' }
  | { status: 502; error: 'homeserver_error' }

/** Everything signup touches, so the logic is testable with fakes. */
export interface SignupDeps {
  countRecentAttempts(ipHash: string, since: Date): Promise<number>
  recordAttempt(ipHash: string): Promise<void>
  /** True if the invite exists, has uses left and has not expired. Does not consume. */
  inviteIsValid(code: string): Promise<boolean>
  /** Atomically consumes one use. False if it became invalid in the meantime. */
  consumeInvite(code: string, userId: string): Promise<boolean>
  register(username: string, password: string): Promise<RegisterResult>
  now(): Date
}

export function hashIp(ip: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex')
}

/**
 * Order matters: rate limit before anything that touches the invite table or the
 * homeserver, validate the invite before registering, consume only after the
 * account exists so a homeserver failure never burns an invite.
 */
export async function signup(
  deps: SignupDeps,
  input: { inviteCode: string; username: string; password: string; ipHash: string },
  limit: RateLimit = SIGNUP_RATE_LIMIT,
): Promise<SignupOutcome> {
  const since = new Date(deps.now().getTime() - limit.windowMs)
  if ((await deps.countRecentAttempts(input.ipHash, since)) >= limit.max) {
    return { status: 429, error: 'rate_limited' }
  }
  await deps.recordAttempt(input.ipHash)

  if (!(await deps.inviteIsValid(input.inviteCode))) return { status: 403, error: 'invalid_invite' }

  const registered = await deps.register(input.username, input.password)
  if (!registered.ok) {
    if (registered.reason === 'username_taken') return { status: 409, error: 'username_taken' }
    if (registered.reason === 'invalid_username') return { status: 400, error: 'invalid_input' }
    return { status: 502, error: 'homeserver_error' }
  }

  // The account exists now. If the invite was consumed by a race, the account still stands;
  // the invite table is the guard on volume, not the source of truth for accounts.
  await deps.consumeInvite(input.inviteCode, registered.userId)
  return { status: 201, userId: registered.userId }
}
