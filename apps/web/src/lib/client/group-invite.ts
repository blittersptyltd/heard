import { isPersonaUserId, localpart, type Connection } from '@heard/core'
import type { AgentInfo } from '@/lib/client/agents-api'

/** An agent the viewer can add to a group: one they own, or an AI persona they are connected to. */
export interface InvitableAgent {
  userId: string
  displayName: string
  source: 'managed' | 'connected'
}

/**
 * Agents to offer under "Add to group". Managed agents (`@agent.<owner>.<slug>`, from the agents
 * table) plus AI personas (`@ai.*`) the viewer is connected to. Personas register themselves and
 * have no owner row, so the agents table alone never lists them. Revoked agents and accounts
 * already joined or invited are left out.
 */
export function invitableAgents(
  managed: AgentInfo[],
  connected: Pick<Connection, 'userId' | 'displayName'>[],
  inRoom: ReadonlySet<string>,
): InvitableAgent[] {
  const out = new Map<string, InvitableAgent>()
  for (const a of managed) {
    if (a.revokedAt || inRoom.has(a.userId)) continue
    out.set(a.userId, { userId: a.userId, displayName: a.displayName, source: 'managed' })
  }
  for (const c of connected) {
    if (!isPersonaUserId(c.userId) || inRoom.has(c.userId) || out.has(c.userId)) continue
    out.set(c.userId, {
      userId: c.userId,
      displayName: c.displayName || localpart(c.userId),
      source: 'connected',
    })
  }
  return [...out.values()].sort((a, b) => a.displayName.localeCompare(b.displayName))
}

function words(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * Turns what was typed into the invite box into a Matrix user id.
 * `@user:server` is used as typed. Otherwise a known account (people the viewer is connected to,
 * and the agents offered above) wins when exactly one matches the typed name: its full username
 * (`ai.tilly_hargreaves`), its username without the `ai.`/`agent.<owner>.` prefix
 * (`tilly_hargreaves`), or a word of its username or display name (`tilly`). Anything else falls
 * back to `@<typed>:<our server>`, the original behaviour.
 */
export function resolveInviteTarget(
  input: string,
  me: string,
  known: { userId: string; displayName?: string | null }[],
): string | null {
  const typed = input.trim().replace(/^@/, '')
  if (!typed) return null
  if (input.trim().startsWith('@') && typed.includes(':')) return `@${typed}`
  const name = typed.toLowerCase()
  const server = me.split(':').slice(1).join(':')
  const unique = (matches: string[]): string | null => {
    const ids = [...new Set(matches)]
    return ids.length === 1 ? ids[0]! : null
  }
  const exact = unique(
    known
      .filter((k) => {
        const lp = localpart(k.userId).toLowerCase()
        const bare = lp.replace(/^ai\./, '').replace(/^agent\.[^.]+\./, '')
        return lp === name || bare === name
      })
      .map((k) => k.userId),
  )
  if (exact) return exact
  if (!name.includes('.') && !name.includes(':')) {
    const byWord = unique(
      known
        .filter(
          (k) =>
            words(localpart(k.userId)).includes(name) || words(k.displayName ?? '').includes(name),
        )
        .map((k) => k.userId),
    )
    if (byWord) return byWord
  }
  return `@${typed}:${server}`
}

/** Readable reason for a failed Matrix invite. */
export function inviteErrorMessage(error: unknown, userId: string): string | null {
  const e = error as { errcode?: string; httpStatus?: number } | null
  if (e?.errcode === 'M_NOT_FOUND' || e?.httpStatus === 404)
    return `No Heard account called ${userId}. Check the username.`
  if (e?.errcode === 'M_FORBIDDEN') return `You cannot invite ${userId} to this community.`
  return null
}
