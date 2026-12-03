import { afterEach, expect, it, vi } from 'vitest'
import {
  localCharacterContext,
  refreshCharacter,
  taskCharacterContext,
} from '../src/liven-context.js'
import type { HeardAgent } from '../src/agent.js'
afterEach(() => vi.unstubAllGlobals())
it('refreshes only the local card, switches to bounded on-demand reads and clears revoked access', async () => {
  const data = new Map(),
    agent = {
      userId: '@ai.summer:test',
      accessToken: 'fixture',
      activity: { store: data },
    } as unknown as HeardAgent
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  const app = 'https://heard.test',
    revision = 'persona-v1:' + 'a'.repeat(64),
    base = {
      linked: true,
      character: 'summer',
      mode: 'compact',
      syncProfile: false,
      status: 'ready',
      revision,
    }
  request.mockResolvedValueOnce(Response.json({ ...base, card: 'An authored voice.' }))
  await refreshCharacter(agent, app)
  expect(await taskCharacterContext(agent, app, 'voice')).toContain('An authored voice.')
  expect(request).toHaveBeenCalledTimes(1)
  request.mockResolvedValueOnce(Response.json({ ...base, unchanged: true }))
  await refreshCharacter(agent, app)
  expect(JSON.parse(request.mock.calls[1]![1].body)).toEqual({ action: 'refresh', revision })
  expect(localCharacterContext(agent.activity.store, agent.userId)).toContain('An authored voice.')
  request.mockResolvedValueOnce(Response.json({ ...base, mode: 'on-demand' }))
  await refreshCharacter(agent, app)
  expect(localCharacterContext(agent.activity.store, agent.userId)).toBe('')
  request.mockResolvedValueOnce(Response.json({ linked: true, fields: { voice: 'Thoughtful' } }))
  expect(await taskCharacterContext(agent, app, 'voice')).toContain('Thoughtful')
  expect(JSON.parse(request.mock.calls[3]![1].body)).toEqual({ action: 'detail', section: 'voice' })
  request.mockResolvedValueOnce(new Response(null, { status: 403 }))
  await refreshCharacter(agent, app)
  expect(await taskCharacterContext(agent, app, 'voice')).toBe('')
})

it('a private connector ignores a public profile sync flag', async () => {
  const agent = {
    userId: '@ai.hm_0123456789abcdef0123:example.test',
    accessToken: 'fixture',
    activity: { store: new Map() },
  } as unknown as HeardAgent
  const request = vi
    .fn()
    .mockResolvedValue(
      Response.json({ linked: true, character: 'summer', mode: 'on-demand', syncProfile: true }),
    )
  vi.stubGlobal('fetch', request)
  await refreshCharacter(agent, 'https://heard.test')
  expect(request).toHaveBeenCalledTimes(1)
})
