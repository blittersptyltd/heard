import type { MatrixClient } from 'matrix-js-sdk'
import { z } from 'zod'

const nameSchema = z.string().trim().max(80)
const userSchema = z.string().regex(/^@[^:]+:.+$/)
const keyFor = (userId: string): `au.heard.contact_name.${string}` =>
  `au.heard.contact_name.${encodeURIComponent(userSchema.parse(userId))}`

/** Personal display preference; never changes the contact's public identity. */
export function contactName(client: MatrixClient, userId: string): string | null {
  const result = nameSchema.safeParse(client.getAccountData(keyFor(userId))?.getContent().name)
  return result.success && result.data ? result.data : null
}

export async function setContactName(
  client: MatrixClient,
  userId: string,
  name: string,
): Promise<void> {
  await client.setAccountData(keyFor(userId), { name: nameSchema.parse(name) })
}
