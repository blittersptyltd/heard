import { afterEach, expect, it, vi } from 'vitest'
import { rememberLivenReturn, destinationAfterLogin } from './liven-return'
afterEach(() => vi.unstubAllGlobals())
function fixture() {
  const values = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    setItem: (key: string, value: string) => values.set(key, value),
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
  })
  return values
}
it('resumes the picker once after authentication', () => {
  fixture()
  rememberLivenReturn()
  expect(destinationAfterLogin()).toBe('/settings/profile/liven/connect')
  expect(destinationAfterLogin()).toBe('/home')
})
it('rejects expired and arbitrary redirect values', () => {
  const values = fixture()
  for (const value of ['https://evil.test', '//evil.test', String(Date.now() - 31 * 60_000)]) {
    values.set('heard.liven.return', value)
    expect(destinationAfterLogin()).toBe('/home')
  }
})
it('retains only the validated selected source through login', () => {
  fixture()
  const source = '11111111-1111-4111-8111-111111111111'
  rememberLivenReturn(source)
  expect(destinationAfterLogin()).toBe(`/settings/profile/liven/connect?sourceProfileId=${source}`)
})
