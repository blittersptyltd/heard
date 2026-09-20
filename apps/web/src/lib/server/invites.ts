import 'server-only'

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
