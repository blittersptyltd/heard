import { expect, it } from 'vitest'
import { assistantAccess, updateOwnerProfile } from '../src/owner-access.js'
import { postAsMe } from '../src/post-as-owner.js'
it('reads grants with the assistant token without any posting request', async () => {
  const out = await assistantAccess({
    appUrl: 'https://heard.test',
    agentToken: 'agent-only',
    fetch: async (url, init) => {
      expect(String(url)).toBe('https://heard.test/api/agents/me/access')
      expect(init?.method).toBe('GET')
      expect(init?.body).toBeUndefined()
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer agent-only')
      return Response.json({ profilePosts: { granted: false }, herds: [{ roomId: '!herd:test' }] })
    },
  })
  expect(out).toHaveProperty('herds')
})
it('forwards the selected herd without substituting the assistant room', async () => {
  await postAsMe({
    appUrl: 'https://heard.test',
    agentToken: 'agent-only',
    herdId: '!herd:test',
    text: 'Approved',
    fetch: async (_url, init) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        herdId: '!herd:test',
        text: 'Approved',
      })
      return Response.json({ roomId: '!herd:test', eventId: '$sent', author: '@owner:test' })
    },
  })
})
it('updates only explicit owner fields and reports partial failures', async () => {
  await expect(
    updateOwnerProfile({
      appUrl: 'https://heard.test',
      agentToken: 'agent-only',
      name: 'Brad',
      fetch: async (url, init) => {
        expect(String(url)).toContain('/api/agents/me/profile')
        expect(JSON.parse(String(init?.body))).toEqual({ name: 'Brad' })
        return Response.json(
          { error: 'profile_update_incomplete', applied: ['name'] },
          { status: 502 },
        )
      },
    }),
  ).rejects.toThrow('already applied: name')
})
