import { describe, expect, it } from 'vitest'
import { HEARD_AGENT_MEMBER_KEY, HEARD_POST_EVENT_TYPE } from '../src/index.js'

describe('agent constants', () => {
  it('are namespaced under au.heard', () => {
    expect(HEARD_AGENT_MEMBER_KEY).toBe('au.heard.agent')
    expect(HEARD_POST_EVENT_TYPE).toBe('au.heard.post')
  })
})
