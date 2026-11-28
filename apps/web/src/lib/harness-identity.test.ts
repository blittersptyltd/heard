import { expect, it } from 'vitest'
import { harnessDirectory } from './harness-identity'

const direct = '@ai.hm_0123456789abcdef0123:test'
const social = '@ai.summer:test'
const row = (user_id: string, harness = 'hermes', fingerprint = 'profile-a') => ({
  user_id,
  harness,
  fingerprint,
})
it('pairs exactly one private and one social account on the same harness identity', () => {
  for (const [account, harness] of [
    [direct, 'hermes'],
    ['@agent.owner.summer:test', 'grokbot'],
  ]) {
    expect(harnessDirectory([row(account, harness), row(social, harness)]).links).toEqual([
      { directUserId: account, socialUserId: social },
    ])
  }
})
it('keeps ambiguous identities, distinct profiles and different harnesses separate', () => {
  for (const rows of [
    [row(direct), row(social), row('@ai.other:test')],
    [row(direct), row(social), row('@agent.owner.other:test')],
    [row(direct), row(social, 'grokbot')],
    [row(direct), row(social, 'hermes', 'profile-b')],
  ])
    expect(harnessDirectory(rows).links).toEqual([])
})
