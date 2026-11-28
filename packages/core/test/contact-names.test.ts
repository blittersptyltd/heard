import { expect, it, vi } from 'vitest'
import type { MatrixClient } from 'matrix-js-sdk'
import { contactName, contactDisplayName, setContactName } from '../src/contact-names.js'

it('persists a trimmed per-contact name and clears it without changing another contact', async () => {
  const data = new Map<string, { name: string }>()
  const setAccountData = vi.fn(async (key: string, value: { name: string }) => {
    data.set(key, value)
  })
  const client = {
    setAccountData,
    getAccountData: (key: string) =>
      data.has(key) ? { getContent: () => data.get(key) } : undefined,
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

it('uses gateway-safe keys and retains legacy names until explicitly cleared', async () => {
  const id = '@ai.elon_management:heardme.app'
  const data = new Map<string, { name: string }>([
    [`au.heard.contact_name.${encodeURIComponent(id)}`, { name: 'Old Elon' }],
  ])
  const client = {
    getAccountData: (key: string) =>
      data.has(key) ? { getContent: () => data.get(key) } : undefined,
    setAccountData: vi.fn(async (key: string, value: { name: string }) => {
      // The SDK encodes the event type once; gateway decodes once and rejects residual escapes.
      expect(decodeURIComponent(encodeURIComponent(key))).not.toMatch(/[%\\\s]/)
      data.set(key, value)
    }),
  } as unknown as MatrixClient
  expect(contactName(client, id)).toBe('Old Elon')
  await setContactName(client, id, 'Elon')
  expect(contactName(client, id)).toBe('Elon')
  await setContactName(client, id, '')
  expect(contactName(client, id)).toBeNull()
})

it('derives agent names while preserving profile names and private overrides', async () => {
  const data = new Map<string, { name: string }>()
  const client = {
    getAccountData: (key: string) =>
      data.has(key) ? { getContent: () => data.get(key) } : undefined,
    setAccountData: async (key: string, value: { name: string }) => {
      data.set(key, value)
    },
  } as unknown as MatrixClient
  const id = '@ai.elon_management:heardme.app'
  expect(contactDisplayName(client, id, 'ai.elon_management')).toBe('Elon')
  expect(contactDisplayName(client, '@agent.brad.kenny-trader:heardme.app')).toBe('Kenny Trader')
  expect(contactDisplayName(client, id, 'Elon Assistant')).toBe('Elon Assistant')
  expect(contactDisplayName(client, '@brad:heardme.app', 'Brad Down')).toBe('Brad Down')
  await setContactName(client, id, 'My Assistant')
  expect(contactDisplayName(client, id, 'Elon Assistant')).toBe('My Assistant')
  await setContactName(client, id, '')
  expect(contactDisplayName(client, id)).toBe('Elon')
})

it('removes the legacy Direct Chat suffix from agent profile names while respecting personal aliases', () => {
  const client = { getAccountData: () => undefined } as unknown as MatrixClient
  const name = 'Summer Hamilton · Direct Chat'
  expect(contactDisplayName(client, '@ai.hm_123:local', name)).toBe('Summer Hamilton')
  expect(contactDisplayName(client, '@summer:local', name)).toBe(name)
  const renamed = {
    getAccountData: () => ({ getContent: () => ({ name }) }),
  } as unknown as MatrixClient
  expect(contactDisplayName(renamed, '@ai.hm_123:local', name)).toBe(name)
})
