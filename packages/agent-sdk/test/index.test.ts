import { describe, expect, it } from 'vitest'
import { HEARD_AGENT_PROFILE_KEY } from '../src/index.js'

describe('agent profile', () => {
  it('is namespaced under au.heard', () => {
    expect(HEARD_AGENT_PROFILE_KEY).toBe('au.heard.agent')
  })
})
