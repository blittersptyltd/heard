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

export async function setContactName(
  client: MatrixClient,
  userId: string,
  name: string,
): Promise<void> {
  await client.setAccountData(keyFor(userId), { name: nameSchema.parse(name) })
}
