import { describe, expect, it } from 'vitest'
import { serverCountries, serverCountry, setupMobile } from './setup-country'

describe('Server setup location', () => {
  it('offers named countries with their calling codes', () => {
    expect(serverCountry('AU')).toEqual({ code: 'AU', label: 'Australia', dial: '+61' })
    expect(serverCountry('ZZ')).toBeUndefined()
    expect(new Set(serverCountries.map((c) => c.code)).size).toBe(serverCountries.length)
  })
  it('requires a country even when mobile is omitted', () => {
    expect(setupMobile('', '')).toBeNull()
    expect(setupMobile('', 'ZZ')).toBeNull()
    expect(setupMobile(' ', 'AU')).toBe('')
  })
  it.each([
    '0412345678',
    '0412 345 678',
    '+61412345678',
    '+61 (0)412-345-678',
    '\u200e＋61\u00a0412‑345‑678\u200b',
  ])('normalizes Australian numbers including paste formatting %s', (input) => {
    expect(setupMobile(input, 'AU')).toEqual({ number: '+61412345678', display: '+61 412 345 678' })
  })
  it.each([
    ['GB', '07400 123456', '+447400123456'],
    ['US', '(202) 555-0123', '+12025550123'],
    ['NZ', '021 123 4567', '+64211234567'],
    ['AU', '+1 202 555 0123', '+12025550123'],
  ] as const)('handles local or international input in %s', (country, input, number) => {
    expect(setupMobile(input, country)).toMatchObject({ number })
  })
  it.each([
    '++61 412 345 678',
    '123',
    'call 0412345678',
    '0412345678 ext. 12',
    '+999123456789',
    '-'.repeat(65),
  ])('rejects malformed input %s', (input) => {
    expect(setupMobile(input, 'AU')).toBeNull()
  })
})
