import { it, expect } from 'vitest'
import { totpCode, verifyTotp, totpSecret, securityHash, backupCodes } from './security-crypto'
it('matches the RFC 6238 SHA-1 vectors using six digits', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  for (const [seconds, expected] of [
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ] as const) {
    expect(totpCode(secret, Math.floor(seconds / 30))).toBe(expected)
    expect(verifyTotp(secret, expected, seconds * 1000)).toBe(Math.floor(seconds / 30))
  }
  expect(verifyTotp(secret, '000000', 59_000)).toBe(null)
})
it('generates unique secrets/codes and binds proof hashes to each challenge', () => {
  expect(totpSecret()).toMatch(/^[A-Z2-7]{32}$/)
  const codes = backupCodes()
  expect(new Set(codes).size).toBe(10)
  expect(securityHash('key', 'one', '12345678')).not.toBe(securityHash('key', 'two', '12345678'))
})
