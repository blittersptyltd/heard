import type { HeardClient } from '@heard/core'
import type { MatrixClient } from '../../../../../packages/core/node_modules/matrix-js-sdk'
// Reuse the recovery codec from the same Matrix SDK installation as Heard.
import { decodeRecoveryKey } from '../../../../../packages/core/node_modules/matrix-js-sdk/lib/crypto-api/recovery-key.js'
import { z } from 'zod'

// A local encryption credential only. No WebAuthn result is accepted as a login proof.
// The Matrix account stores only public parameters and authenticated ciphertext.
const EVENT = 'au.heard.message_passkey'
const bytes = (size: number) => crypto.getRandomValues(new Uint8Array(size))
const encode = (data: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(data)))
const decode = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
const record = z.object({
  version: z.literal(1),
  keyId: z.string().min(1).max(512),
  credential: z.string().min(4).max(1364).base64(),
  salt: z.string().length(44).base64(),
  iv: z.string().length(16).base64(),
  ciphertext: z.string().min(24).max(512).base64(),
})
export type MessagePasskey = z.infer<typeof record>
declare module '../../../../../packages/core/node_modules/matrix-js-sdk' {
  interface AccountDataEvents {
    'au.heard.message_passkey': MessagePasskey
  }
}
export type PendingPasskey = Pick<MessagePasskey, 'credential' | 'salt'>

export function supportsPasskeys() {
  return typeof PublicKeyCredential !== 'undefined' && !!navigator.credentials && !!crypto.subtle
}

export async function readMessagePasskey(heard: HeardClient) {
  const saved = record.safeParse(await heard.matrix.getAccountDataFromServer(EVENT))
  if (!saved.success) return null
  const current = await heard.matrix.secretStorage.getDefaultKeyId()
  return saved.data.keyId === current ? saved.data : null
}

export async function createMessagePasskey(userId: string): Promise<PendingPasskey> {
  const result = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'Heard messages' },
      user: { id: bytes(32), name: userId, displayName: userId },
      challenge: bytes(32),
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      extensions: { prf: {} },
      timeout: 60000,
    },
  })
  if (!(result instanceof PublicKeyCredential) || !result.getClientExtensionResults().prf?.enabled)
    throw new Error('Message encryption unavailable')
  return { credential: encode(result.rawId), salt: encode(bytes(32).buffer) }
}

async function deriveWrappingKey(data: PendingPasskey) {
  const salt = decode(data.salt)
  if (salt.length !== 32) throw new Error('Invalid salt')
  const result = await navigator.credentials.get({
    publicKey: {
      challenge: bytes(32),
      allowCredentials: [{ type: 'public-key', id: decode(data.credential) }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: salt } } },
      timeout: 60000,
    },
  })
  if (
    !(result instanceof PublicKeyCredential) ||
    encode(result.rawId) !== data.credential ||
    !(result.response instanceof AuthenticatorAssertionResponse)
  )
    throw new Error('Wrong credential')
  const flags = new Uint8Array(result.response.authenticatorData)[32] ?? 0
  const secret = result.getClientExtensionResults().prf?.results?.first
  if (!(flags & 0x04) || !secret || secret.byteLength !== 32) throw new Error('Verification failed')
  const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt', 'decrypt'])
  // Require both backup eligibility and actual backup before offering to skip manual storage.
  return { key, backedUp: (flags & 0x18) === 0x18 }
}

function params(heard: HeardClient, data: Omit<MessagePasskey, 'ciphertext'>) {
  return {
    name: 'AES-GCM',
    iv: decode(data.iv),
    additionalData: new TextEncoder().encode(
      JSON.stringify([
        EVENT,
        data.version,
        location.origin,
        heard.userId,
        data.keyId,
        data.credential,
        data.salt,
      ]),
    ),
  }
}

async function open(heard: HeardClient, key: CryptoKey, saved: MessagePasskey) {
  const plain = await crypto.subtle.decrypt(params(heard, saved), key, decode(saved.ciphertext))
  try {
    const value = new TextDecoder().decode(plain)
    if (!(await matchesRecoveryKey(heard.matrix, saved.keyId, value)))
      throw new Error('Key changed')
    return value
  } finally {
    new Uint8Array(plain).fill(0)
  }
}

export async function saveMessagePasskey(
  heard: HeardClient,
  pending: PendingPasskey,
  recovery: string,
) {
  const { key, backedUp } = await deriveWrappingKey(pending)
  const keyId = await heard.matrix.secretStorage.getDefaultKeyId()
  if (!keyId || !(await matchesRecoveryKey(heard.matrix, keyId, recovery)))
    throw new Error('Invalid recovery key')
  const data = { version: 1 as const, keyId, ...pending, iv: encode(bytes(12).buffer) }
  const ciphertext = encode(
    await crypto.subtle.encrypt(params(heard, data), key, new TextEncoder().encode(recovery)),
  )
  await heard.matrix.setAccountData(EVENT, { ...data, ciphertext })
  const saved = await readMessagePasskey(heard)
  if (
    !saved ||
    saved.credential !== pending.credential ||
    (await open(heard, key, saved)) !== recovery
  )
    throw new Error('Could not confirm backup')
  return { backedUp }
}

export async function unlockMessages(heard: HeardClient, saved: MessagePasskey) {
  const { key } = await deriveWrappingKey(saved)
  await heard.restoreFromRecoveryKey(await open(heard, key, saved))
}

/** Validate a key before protecting it, without importing secrets or changing device trust. */
export async function matchesRecoveryKey(
  client: MatrixClient,
  keyId: string,
  encoded: string,
): Promise<boolean> {
  const current = await client.secretStorage.getKey()
  if (!current || current[0] !== keyId || !current[1].mac || !current[1].iv) return false
  const bytes = decodeRecoveryKey(encoded.replace(/\s+/g, ''))
  try {
    return await client.secretStorage.checkKey(bytes, current[1])
  } finally {
    bytes.fill(0)
  }
}
