import type { MatrixClient } from 'matrix-js-sdk'
import { z } from 'zod'

const nameSchema = z.string().trim().max(80)
const userSchema = z.string().regex(/^@[^:]+:.+$/)
const keyFor = (userId: string): `au.heard.contact_name.${string}` =>
  `au.heard.contact_name.v2.${Array.from(new TextEncoder().encode(userSchema.parse(userId)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`

/** Personal display preference; never changes the contact's public identity. */
export function contactName(client: MatrixClient, userId: string): string | null {
  // Prefer even an explicitly cleared v2 name over an old saved value.
  const event =
    client.getAccountData(keyFor(userId)) ??
    client.getAccountData(`au.heard.contact_name.${encodeURIComponent(userId)}`)
  const result = nameSchema.safeParse(event?.getContent().name)
  return result.success && result.data ? result.data : null
}

/** Keep real profile names; humanise only technical agent handles. */
export function contactDisplayName(
  client: MatrixClient,
  userId: string,
  profileName?: string | null,
): string {
  const saved = contactName(client, userId)
  if (saved) return saved
  const handle = userId.replace(/^@/, '').split(':')[0] ?? userId
  const profile = profileName?.trim()
  if (profile && profile !== userId && profile.replace(/^@/, '') !== handle) {
    // Older setup prompts appended the chat type to private agents' profile names.
    if (/^(ai|agent)\./.test(handle)) return profile.replace(/\s+·\s+Direct Chat$/i, '') || profile
    return profile
  }
  if (!/^(ai|agent)\./.test(handle)) return profile || userId
  const slug = handle.startsWith('agent.') ? handle.split('.').slice(2).join('.') : handle.slice(3)
  const friendly = slug
    .replace(/(?:[._-]management)$/, '')
    .replace(/[._-]+/g, ' ')
    .trim()
  return friendly
    ? friendly.replace(/\b\p{L}/gu, (letter) => letter.toUpperCase())
    : profile || userId
}

export async function setContactName(
  client: MatrixClient,
  userId: string,
  name: string,
): Promise<void> {
  await client.setAccountData(keyFor(userId), { name: nameSchema.parse(name) })
}
