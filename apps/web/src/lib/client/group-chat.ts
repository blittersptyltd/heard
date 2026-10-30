'use client'

import {
  MAX_AGENTS_PER_GROUP,
  createGroupChat,
  isAgentUserId,
  isPersonaUserId,
  localpart,
  type HeardClient,
} from '@heard/core'
import { prepareCroppedPicture, type SquareCrop } from '@/lib/client/images'

/** Someone you can message: a connection you have not blocked. */
export interface Contact {
  userId: string
  name: string
  avatarMxc: string | null
  /** AI persona or agent account; shown with an AI badge and counted toward the group cap. */
  isAgent: boolean
  /** "@username", set only when another contact has the same name, to tell them apart. */
  handle?: string
}

/** Connections you can DM or add to a group, alphabetical. Pending and blocked people are left out. */
export function messageContacts(heard: HeardClient): Contact[] {
  const pending = new Set(heard.pendingConnections().map((p) => p.userId))
  const contacts = heard
    .connections()
    .filter((c) => !pending.has(c.userId) && !heard.matrix.isUserIgnored(c.userId))
    .map((c) => ({
      userId: c.userId,
      name: c.displayName?.trim() || localpart(c.userId),
      avatarMxc: c.avatarUrl,
      isAgent: isAgentUserId(c.userId) || isPersonaUserId(c.userId),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return withClashHandles(contacts)
}

/** Adds the handle to contacts whose names clash (ignoring case and spacing), and only those. */
export function withClashHandles(contacts: Contact[]): Contact[] {
  const key = (name: string) => name.trim().toLocaleLowerCase()
  const counts = new Map<string, number>()
  for (const c of contacts) counts.set(key(c.name), (counts.get(key(c.name)) ?? 0) + 1)
  return contacts.map((c) =>
    (counts.get(key(c.name)) ?? 0) > 1 ? { ...c, handle: `@${localpart(c.userId)}` } : c,
  )
}

/**
 * The line under a group chat's name: joined people, then who has not joined yet, e.g.
 * "Kirra Walsh · Waiting for Salem Silva, Tilly Hargreaves to join".
 */
export function groupChatSubtitle(
  others: { userId: string; displayName: string | null; membership: 'join' | 'invite' }[],
): string {
  const name = (m: { userId: string; displayName: string | null }) =>
    m.displayName || localpart(m.userId)
  const joined = others.filter((m) => m.membership === 'join').map(name)
  const invited = others.filter((m) => m.membership === 'invite').map(name)
  const waiting = invited.length ? `Waiting for ${invited.join(', ')} to join` : ''
  return [joined.join(', '), waiting].filter(Boolean).join(' · ') || 'Only you'
}

/** Case-insensitive match on name or username. */
export function filterContacts(contacts: Contact[], query: string): Contact[] {
  const q = query.trim().toLowerCase().replace(/^@/, '')
  if (!q) return contacts
  return contacts.filter(
    (c) => c.name.toLowerCase().includes(q) || localpart(c.userId).toLowerCase().includes(q),
  )
}

/** Whether another agent can still be picked: groups hold at most MAX_AGENTS_PER_GROUP. */
export function agentCapReached(contacts: Contact[], selected: ReadonlySet<string>): boolean {
  return contacts.filter((c) => c.isAgent && selected.has(c.userId)).length >= MAX_AGENTS_PER_GROUP
}

export interface NewGroupChat {
  name: string
  members: string[]
  picture: { file: File; crop: SquareCrop } | null
}

const MAX_PICTURE_BYTES = 10 * 1024 * 1024

/**
 * Uploads the picture (if any) and creates the group chat. Room pictures are plain media on the
 * homeserver, as Groups covers are: Matrix has no encrypted room avatar.
 */
export async function startGroupChat(heard: HeardClient, input: NewGroupChat): Promise<string> {
  let avatarMxc: string | null = null
  if (input.picture) {
    if (input.picture.file.size > MAX_PICTURE_BYTES) throw new Error('Choose an image under 10 MB.')
    const image = await prepareCroppedPicture(input.picture.file, input.picture.crop)
    const uploaded = await heard.matrix.uploadContent(image.blob, {
      type: image.mimetype,
      name: 'group.jpg',
      includeFilename: false,
    })
    avatarMxc = uploaded.content_uri
  }
  return createGroupChat(heard.matrix, { name: input.name, members: input.members, avatarMxc })
}
