import { expect, it, vi } from 'vitest'
import { HEARD_AGENT_MEMBER_KEY, HeardAgent } from '../src/agent.js'

it('reuses an unchanged Matrix badge but refreshes changed metadata and membership', async () => {
  const runtimeDetails = { harness: 'Hermes', host: 'home', model: undefined }
  const state = {
    membership: 'join',
    displayname: 'Sample',
    [HEARD_AGENT_MEMBER_KEY]: {
      host: 'home',
      owner: '@owner:test',
      runtime: 'Hermes',
      harness: 'Hermes',
    },
  }
  const sendStateEvent = vi.fn()
  const agent = Object.assign(Object.create(HeardAgent.prototype), {
    options: { ownerUserId: '@owner:test', runtimeLabel: 'Hermes', runtimeDetails },
    me: '@agent:test',
    client: { getRoomStateEvent: async () => state, sendStateEvent },
  })
  await agent.markSelf('!room:test')
  expect(sendStateEvent).not.toHaveBeenCalled()
  runtimeDetails.host = 'office'
  await agent.markSelf('!room:test')
  expect(sendStateEvent).toHaveBeenCalledWith('!room:test', 'm.room.member', '@agent:test', {
    ...state,
    [HEARD_AGENT_MEMBER_KEY]: { ...state[HEARD_AGENT_MEMBER_KEY], host: 'office' },
  })
  runtimeDetails.host = 'home'
  state.membership = 'invite'
  await agent.markSelf('!room:test')
  expect(sendStateEvent).toHaveBeenCalledTimes(2)
})
