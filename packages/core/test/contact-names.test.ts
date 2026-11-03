import { expect, it, vi } from 'vitest'
import type { MatrixClient } from 'matrix-js-sdk'
import { contactName, setContactName } from '../src/contact-names.js'

it('persists a trimmed per-contact name and clears it without changing another contact', async () => {
  const data = new Map<string, { name: string }>()
  const setAccountData = vi.fn(async (key: string, value: { name: string }) => {
    data.set(key, value)
  })
  const client = {
    setAccountData,
    getAccountData: (key: string) => ({ getContent: () => data.get(key) ?? {} }),
  } as unknown as MatrixClient
  expect(contactName(client, '@ai.elon:local')).toBeNull()
  await setContactName(client, '@ai.elon:local', '  Elon  ')
  expect(contactName(client, '@ai.elon:local')).toBe('Elon')
  expect(contactName(client, '@ai.other:local')).toBeNull()
  await expect(setContactName(client, '@ai.elon:local', 'x'.repeat(81))).rejects.toThrow()
  expect(contactName(client, '@ai.elon:local')).toBe('Elon')
  await setContactName(client, '@ai.elon:local', '')
  expect(contactName(client, '@ai.elon:local')).toBeNull()
})
