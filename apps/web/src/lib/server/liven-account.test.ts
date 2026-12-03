import { expect, it } from 'vitest'
import { matchingAgentPairs } from './liven-account'
const verified = [{ target: 'target-a', link: 'link-a', agent: '@ai.a:test' }]
const char = (id: string, link: string) => ({
  id,
  name: 'Same name',
  targets: [{ id: 'target-a', link }],
})
it('requires the same target and link on both sides and leaves ambiguous matches unpaired', () => {
  expect(matchingAgentPairs([char('a', 'link-a'), char('b', 'expired-link')], verified)).toEqual([
    { character_id: 'a', agent_id: '@ai.a:test' },
  ])
  expect(matchingAgentPairs([char('a', 'link-a'), char('b', 'link-a')], verified)).toEqual([])
  expect(matchingAgentPairs([char('a', 'link-a')], [])).toEqual([])
})
