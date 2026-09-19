import 'server-only'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { serverEnv } from './env'

/** AES-256-GCM, stored as iv:tag:ciphertext (hex). Same shape as the BOS estate uses. */
export function encryptSecret(plain: string): string {
  const key = Buffer.from(serverEnv().APP_ENCRYPTION_KEY, 'hex')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return `${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${enc.toString('hex')}`
}

export function decryptSecret(stored: string): string {
  const [ivHex, tagHex, dataHex] = stored.split(':')
  if (!ivHex || !tagHex || !dataHex) throw new Error('heard: malformed secret')
  const key = Buffer.from(serverEnv().APP_ENCRYPTION_KEY, 'hex')
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'))
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString(
    'utf8',
  )
}
