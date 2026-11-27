import type { MatrixClient } from 'matrix-js-sdk'
import { z } from 'zod'
import { agentMarkOf, isPersonaUserId } from './agents.js'
import { privateAgentChats } from './private-agents.js'

export const AGENT_IDENTITY_LINKS = 'au.heard.agent_identity_links'
const userId = z
  .string()
  .regex(/^@[^:]+:[^\s]+$/)
  .max(255)
const linkSchema = z.object({ directUserId: userId, socialUserId: userId })
const linksSchema = z.object({ version: z.literal(1), links: z.array(linkSchema).max(200) })
export type AgentIdentityLink = z.infer<typeof linkSchema>

/** Owner-only organisation metadata. Never consulted by task admission or permission checks. */
export function agentIdentityLinks(client: MatrixClient): AgentIdentityLink[] {
  const parsed = linksSchema.safeParse(client.getAccountData(AGENT_IDENTITY_LINKS)?.getContent())
  if (!parsed.success) return []
  const counts = new Map<string, number>()
  for (const { directUserId, socialUserId } of parsed.data.links) {
    for (const id of [directUserId, socialUserId]) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return parsed.data.links.filter(
    (link) => counts.get(link.directUserId) === 1 && counts.get(link.socialUserId) === 1,
  )
}

/** Discovery hints from joined rooms, not proof of management authority. Linking grants no access. */
export function managedSocialIdentities(
  client: MatrixClient,
  connectorSocialIds: readonly string[] = [],
): { userId: string; name: string; runtime: string }[] {
  const owner = client.getUserId()
  if (!owner) return []
  const privateIds = new Set(privateAgentChats(client).map((chat) => chat.userId))
  const found = new Map<string, { userId: string; name: string; runtime: string }>()
  const eligible = (id: string) =>
    isPersonaUserId(id) && !/^@ai\.hm_[a-f0-9]{20}:/.test(id) && !privateIds.has(id)
  const connectorIds = new Set(connectorSocialIds.filter(eligible))
  for (const id of connectorIds) {
    found.set(id, { userId: id, name: id, runtime: '' })
  }
  for (const room of client.getRooms()) {
    if (room.getMyMembership() !== 'join') continue
    for (const member of room.getJoinedMembers()) {
      if (!eligible(member.userId)) continue
      const mark = agentMarkOf(room, member.userId)
      if (mark?.owner !== owner && !connectorIds.has(member.userId)) continue
      const previous = found.get(member.userId)
      found.set(member.userId, {
        userId: member.userId,
        name: member.rawDisplayName || previous?.name || member.userId,
        runtime: mark?.host || mark?.runtime || previous?.runtime || '',
      })
    }
  }
  return [...found.values()]
}

export async function setAgentIdentityLink(
  client: MatrixClient,
  directUserId: string,
  socialUserId: string | null,
  connectorSocialIds: readonly string[] = [],
): Promise<void> {
  userId.parse(directUserId)
  if (
    !client.getUserId() ||
    !privateAgentChats(client).some((chat) => chat.userId === directUserId)
  )
    throw new Error('Open a verified Direct Chat with this agent before linking identities.')
  if (socialUserId !== null) {
    userId.parse(socialUserId)
    if (
      directUserId === socialUserId ||
      !managedSocialIdentities(client, connectorSocialIds).some(
        (identity) => identity.userId === socialUserId,
      )
    )
      throw new Error('Choose a separate AI persona from your managed identities.')
  }
  // Read the current account data so saving does not overwrite another device's unrelated links.
  const stored = await client.getAccountDataFromServer(AGENT_IDENTITY_LINKS)
  const saved = linksSchema.safeParse(stored)
  if (stored != null && !saved.success)
    throw new Error('Could not read the saved identity links. No changes were made.')
  const links = saved.success ? saved.data.links : []
  if (
    socialUserId &&
    links.some(
      (link) =>
        link.directUserId !== directUserId &&
        (link.socialUserId === socialUserId ||
          link.directUserId === socialUserId ||
          link.socialUserId === directUserId),
    )
  )
    throw new Error('This persona is already linked to another agent. Unlink it there first.')
  const next = links.filter((link) => link.directUserId !== directUserId)
  if (socialUserId) next.push({ directUserId, socialUserId })
  const content = linksSchema.parse({ version: 1, links: next })
  await client.setAccountData(AGENT_IDENTITY_LINKS, content)
}
