import 'server-only'
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function totpSecret(): string {
  let bits = ''
  for (const byte of randomBytes(20)) bits += byte.toString(2).padStart(8, '0')
  return bits
    .match(/.{5}/g)!
    .map((chunk) => ALPHABET[parseInt(chunk, 2)])
    .join('')
}
export function totpCode(secret: string, step: number): string {
  const bits = [...secret]
    .map((char) => ALPHABET.indexOf(char).toString(2).padStart(5, '0'))
    .join('')
  const key = Buffer.from(bits.match(/.{8}/g)!.map((chunk) => parseInt(chunk, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = createHmac('sha1', key).update(counter).digest()
  const offset = digest[19]! & 15
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
export function equalSecret(a: string, b: string): boolean {
  const left = Buffer.from(a),
    right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
export function verifyTotp(secret: string, code: string, now = Date.now()): number | null {
  if (!/^[A-Z2-7]{32}$/.test(secret) || !/^\d{6}$/.test(code)) return null
  const current = Math.floor(now / 30_000)
  for (const step of [current, current - 1, current + 1]) {
    if (step >= 0 && equalSecret(totpCode(secret, step), code)) return step
  }
  return null
}
export function securityHash(key: string, purpose: string, value: string): string {
  return createHmac('sha256', key).update(`${purpose}\0${value}`).digest('hex')
}
export function emailCode(): string {
  return String(randomInt(0, 100_000_000)).padStart(8, '0')
}
export function backupCodes(): string[] {
  return Array.from({ length: 10 }, () => randomBytes(12).toString('hex'))
}
