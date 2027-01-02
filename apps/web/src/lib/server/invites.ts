import 'server-only'
import { z } from 'zod'

/** Members bring people in themselves: a code with a few uses and a short life. */
export const INVITE_DEFAULT_USES = 5
export const INVITE_DEFAULT_DAYS = 30
/** Live codes one member may hold at a time. Keeps a leaked account from minting endlessly. */
export const INVITE_MAX_LIVE = 10

export interface InviteRow {
  code: string
  created_by: string | null
  uses_left: number
  expires_at: string | null
  created_at: string
}

export interface InviteDeps {
  listMine(userId: string): Promise<InviteRow[]>
  insert(row: {
    code: string
    created_by: string
    uses_left: number
    expires_at: string
  }): Promise<void>
  remove(userId: string, code: string): Promise<boolean>
  makeCode(): string
  now(): Date
}

export function isLive(row: InviteRow, now: Date): boolean {
  return row.uses_left > 0 && (!row.expires_at || new Date(row.expires_at) > now)
}

export async function listInvites(deps: InviteDeps, userId: string): Promise<InviteRow[]> {
  const rows = await deps.listMine(userId)
  const now = deps.now()
  return rows.filter((r) => isLive(r, now))
}

export async function createInvite(
  deps: InviteDeps,
  userId: string,
): Promise<{ status: 201; invite: InviteRow } | { status: 429; error: 'too_many_invites' }> {
  const live = await listInvites(deps, userId)
  if (live.length >= INVITE_MAX_LIVE) return { status: 429, error: 'too_many_invites' }
  const now = deps.now()
  const expires = new Date(now.getTime() + INVITE_DEFAULT_DAYS * 24 * 60 * 60 * 1000)
  const invite: InviteRow = {
    code: deps.makeCode(),
    created_by: userId,
    uses_left: INVITE_DEFAULT_USES,
    expires_at: expires.toISOString(),
    created_at: now.toISOString(),
  }
  await deps.insert({
    code: invite.code,
    created_by: userId,
    uses_left: invite.uses_left,
    expires_at: invite.expires_at as string,
  })
  return { status: 201, invite }
}

/** Only the member who made a code can revoke it. */
export async function revokeInvite(
  deps: InviteDeps,
  userId: string,
  code: string,
): Promise<boolean> {
  return deps.remove(userId, code)
}

const requestId = z.string().uuid()
const directInvite = z.union([
  z.strictObject({ email: z.string().trim().email().max(254), requestId }),
  z.strictObject({ phone: z.string().regex(/^\+[1-9]\d{7,14}$/), requestId }),
])

export interface DirectInviteDeps extends InviteDeps {
  tokenFor(userId: string, destination: string, requestId: string, channel: 'email' | 'sms'): string
  recordSent(userId: string, code: string, label: string): Promise<void>
  sendEmail(email: string, token: string, userId: string): Promise<void>
  prepareSms(
    userId: string,
    phone: string,
  ): Promise<
    | { error: 'invalid_input' | 'sms_unavailable' | 'sms_throttled' | 'too_many_invites' }
    | { send: (code: string) => Promise<'accepted' | 'failed' | 'unknown'> }
  >
}

function emailHint(email: string) {
  const [name, host] = email.split('@')
  return (name ?? '').slice(0, 2) + '•••@' + (host ?? '').slice(0, 1) + '•••'
}

/** Direct invitations share a quota and signup flow. Only the delivery provider gets the link. */
export async function sendDirectInvite(deps: DirectInviteDeps, userId: string, input: unknown) {
  const parsed = directInvite.safeParse(input)
  if (!parsed.success) return { status: 400, error: 'invalid_input' } as const
  const { data } = parsed
  const code =
    'phone' in data
      ? deps.tokenFor(userId, data.phone, data.requestId, 'sms')
      : deps.tokenFor(userId, data.email, data.requestId, 'email')
  const now = deps.now()
  const rows = await deps.listMine(userId)
  const existing = rows.find((row) => row.code === code)
  if (existing) {
    // Keep the retry window at 24 hours, even for providers with longer retention.
    if (!isLive(existing, now) || now.getTime() - Date.parse(existing.created_at) >= 86_400_000)
      return { status: 409, error: 'invite_retry_expired' } as const
  } else {
    if (rows.filter((row) => Date.parse(row.created_at) > now.getTime() - 86_400_000).length >= 20)
      return { status: 429, error: 'too_many_invites' } as const
  }

  // Check availability and throttle every SMS attempt, including retries, before minting.
  const sms = 'phone' in data ? await deps.prepareSms(userId, data.phone) : null
  if (sms && 'error' in sms) {
    const status = sms.error === 'invalid_input' ? 400 : sms.error === 'sms_unavailable' ? 503 : 429
    return { status, error: sms.error } as const
  }
  if (!existing) {
    await deps.insert({
      code,
      created_by: userId,
      uses_left: 1,
      expires_at: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
    })
  }
  try {
    if (sms) {
      const status = await sms.send(code)
      if (status !== 'accepted')
        return { status: 503, error: status === 'unknown' ? 'sms_unknown' : 'sms_failed' } as const
    } else if ('email' in data) {
      await deps.sendEmail(data.email, code, userId)
    }
  } catch {
    // Reuse the link on retry. Only providers with idempotency support can suppress duplicate messages.
    return { status: 503, error: sms ? 'sms_unknown' : 'email_unavailable' } as const
  }
  // Invitation codes are minted before delivery so a failed request can be retried.
  // A bookkeeping error after acceptance must never prompt a second send.
  const label =
    'phone' in data ? 'SMS ••• ' + data.phone.slice(-4) : 'Email ' + emailHint(data.email)
  try {
    await deps.recordSent(userId, code, label)
    return { status: 200, sent: true } as const
  } catch {
    return { status: 200, sent: true, unlisted: true } as const
  }
}
