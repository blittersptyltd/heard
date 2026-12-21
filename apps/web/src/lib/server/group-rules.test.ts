import { describe, expect, it } from 'vitest'
import {
  changeGroupRules,
  readGroupRules,
  groupRulesInput,
  type GroupRulesDeps,
  type GroupRulesRecord,
} from './group-rules'
function setup() {
  let record: GroupRulesRecord | null = null
  const accepted = new Map<string, string>()
  const deps: GroupRulesDeps = {
    read: async () => record,
    creator: async () => '@owner:test',
    accepted: async (_room, user, version) => accepted.get(user) === version,
    save: async (next) => {
      record = next
    },
    accept: async (_room, user, version) => {
      accepted.set(user, version)
    },
  }
  return deps
}
describe.each(['!group:test', '!' + 'a'.repeat(43)])('group rules for %s', (roomId) => {
  it('restricts editing to the creator and validates boundaries', async () => {
    const deps = setup()
    await expect(
      changeGroupRules(deps, '@member:test', { action: 'save', roomId, rules: 'Hello' }),
    ).rejects.toThrow('creator')
    expect(
      groupRulesInput.safeParse({ action: 'save', roomId, rules: 'x'.repeat(5001) }).success,
    ).toBe(false)
  })
  it('requires acceptance of the current version and preserves acceptance on unchanged saves', async () => {
    const deps = setup()
    const first = await changeGroupRules(
      deps,
      '@owner:test',
      groupRulesInput.parse({
        action: 'save',
        roomId,
        rules: 'Be kind',
      }),
    )
    expect((await readGroupRules(deps, roomId, '@member:test')).accepted).toBe(false)
    await changeGroupRules(
      deps,
      '@member:test',
      groupRulesInput.parse({
        action: 'accept',
        roomId,
        version: first.version!,
      }),
    )
    expect((await readGroupRules(deps, roomId, '@member:test')).accepted).toBe(true)
    expect(
      (await changeGroupRules(deps, '@owner:test', { action: 'save', roomId, rules: 'Be kind' }))
        .version,
    ).toBe(first.version)
    await changeGroupRules(deps, '@owner:test', {
      action: 'save',
      roomId,
      rules: 'Be kind. No spoilers.',
    })
    expect((await readGroupRules(deps, roomId, '@member:test')).accepted).toBe(false)
    await expect(
      changeGroupRules(deps, '@member:test', { action: 'accept', roomId, version: first.version! }),
    ).rejects.toThrow('changed')
    await changeGroupRules(deps, '@owner:test', { action: 'save', roomId, rules: '' })
    expect((await readGroupRules(deps, roomId, '@member:test')).accepted).toBe(true)
  })
  it('does not require an extra step when rules are absent', async () => {
    expect((await readGroupRules(setup(), roomId, '@member:test')).accepted).toBe(true)
  })
})
