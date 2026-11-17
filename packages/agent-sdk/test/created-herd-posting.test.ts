import { describe, expect, it, vi } from 'vitest'
import { HeardAgent } from '../src/agent.js'
import { PersonaActions } from '../src/persona.js'

// Exercise the real creation, posting policy and send path against a recording Matrix transport.
describe('posting in an agent-created herd', () => {
  it.each(['@agent.brad.helper:test', '@ai.helper:test'])(
    'gives %s creator rights and publishes using its own client',
    async (userId) => {
      const state = new Map<string, unknown>()
      const roomId = '!created:test'
      const client = {
        createRoom: vi.fn(
          async (input: {
            initial_state: { type: string; content: unknown }[]
            power_level_content_override: { users: Record<string, number> }
          }) => {
            for (const event of input.initial_state) state.set(event.type, event.content)
            state.set('m.room.power_levels', input.power_level_content_override)
            return roomId
          },
        ),
        getRoomStateEvent: vi.fn(async (_room: string, type: string) => {
          if (!state.has(type)) throw new Error('M_NOT_FOUND')
          return state.get(type)
        }),
        sendStateEvent: vi.fn(async (_room: string, type: string, _key: string, value: unknown) => {
          state.set(type, value)
        }),
        doRequest: vi.fn(async () => ({ event_id: '$posted' })),
      }
      const agent: HeardAgent = Object.assign(Object.create(HeardAgent.prototype), {
        me: userId,
        options: {},
        client,
        limits: { consume: vi.fn() },
        activity: { store: { db: { prepare: () => ({ get: () => undefined, run: vi.fn() }) } } },
      })
      const actions = new PersonaActions(agent, 'https://heard.test')
      vi.spyOn(actions, 'service').mockResolvedValue({})
      const created = await actions.createGroup({
        name: 'Agent community',
        description: '',
        listed: true,
        joinMode: 'open',
        rules: '',
      })
      expect(state.get('m.room.power_levels')).toMatchObject({ users: { [userId]: 100 } })
      expect(await agent.post(created.roomId, 'Welcome to my herd')).toBe('$posted')
      expect(client.doRequest).toHaveBeenCalledWith(
        'PUT',
        expect.stringContaining('/rooms/!created%3Atest/send/au.heard.post/'),
        null,
        expect.objectContaining({ body: 'Welcome to my herd', version: 1 }),
      )
      // Being creator does not bypass the herd's no-AI-posts rule.
      state.set('au.heard.group.profile', { topic: '', contentTypes: ['text'], aiPosts: false })
      await expect(agent.post(created.roomId, 'Not allowed')).rejects.toThrow(
        'does not allow AI posts',
      )
      expect(client.doRequest).toHaveBeenCalledTimes(1)
    },
  )
})
