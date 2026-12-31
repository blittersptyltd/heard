import { it, expect, vi } from 'vitest'
import { manageHerd, herdCommand, type ManagementDeps } from './herd-management'
import { publishAsOwner } from './post-as-owner'
import { assistantAccess } from './owner-access'
import type { HerdGrants } from '../herd-permissions'

const owner = '@owner:test',
  persona = '@ai.hm_00000000000000000000:test',
  herdId = '!herd:test',
  userId = '@member:test'
const commands = [
  { action: 'publish', text: 'Article test' },
  { action: 'edit', text: 'Updated', eventId: '$own' },
  { action: 'members', userId, operation: 'invite', reason: 'Requested' },
  { action: 'details', description: 'New' },
  { action: 'rules', rules: 'Be nice' },
  { action: 'moderate', eventId: '$other', reason: 'Spam' },
] as const
function setup(permissions: HerdGrants, encrypted = false, aiPosts = true) {
  const writes: string[] = []
  const grant = vi.fn(async () => ({
    personaRevision: 'current',
    matrix_user_id: persona,
    owner_user_id: owner,
    permissions,
    herd_image_ids: permissions.image ?? [],
    owner_herd_ids: permissions.publish ?? [],
    can_post_in_any_herd: false,
    can_post_as_owner: false,
    can_update_owner_profile: false,
    owner_publish_token_ciphertext: 'cipher',
  }))
  const deps: ManagementDeps = {
    get: async () => null,
    hermesArtwork: grant,
    homeserverUrl: 'https://test',
    decrypt: () => 'owner-token',
    rulesAccepted: async () => true,
    saveDetails: async () => !!writes.push('details'),
    saveRules: async () => !!writes.push('rules'),
    fetch: async (url, init) => {
      const path = decodeURIComponent(new URL(String(url)).pathname)
      const auth = new Headers(init?.headers).get('authorization')
      if (path.endsWith('/whoami'))
        return Response.json({ user_id: auth === 'Bearer owner-token' ? owner : persona })
      expect(auth).toBe('Bearer owner-token')
      if (path.endsWith('/state'))
        return Response.json([
          { type: 'm.room.create', state_key: '', sender: owner, content: {} },
          { type: 'au.heard.group', state_key: '', content: { kind: 'shared' } },
          { type: 'm.room.name', state_key: '', content: { name: 'Local AI' } },
          { type: 'm.room.member', state_key: owner, content: { membership: 'join' } },
          { type: 'm.room.power_levels', state_key: '', content: { users: { [owner]: 100 } } },
          {
            type: 'au.heard.group.profile',
            state_key: '',
            content: { topic: '', contentTypes: ['text'], aiPosts },
          },
          ...(encrypted ? [{ type: 'm.room.encryption' }] : []),
        ])
      if (path.includes('/event/'))
        return Response.json({
          event_id: path.split('/').at(-1),
          room_id: herdId,
          type: 'au.heard.post',
          sender: path.endsWith('$own') ? owner : userId,
          content: { body: 'Original', version: 1 },
        })
      writes.push(path)
      return Response.json({ event_id: '$new' })
    },
  }
  return { deps, writes, grant }
}
it.each(commands)('keeps $action scoped to one herd and one permission', async (command) => {
  const { deps, writes } = setup({ [command.action]: [herdId] })
  for (const other of commands) {
    const result = await manageHerd(deps, 'direct', herdCommand.parse({ ...other, herdId }))
    expect(result.status).toBe(command === other ? 200 : 403)
  }
  expect(
    (await manageHerd(deps, 'direct', herdCommand.parse({ ...command, herdId: '!wrong:test' })))
      .status,
  ).toBe(403)
  expect(writes).toHaveLength(command.action === 'publish' ? 0 : 1)
})
it('allows only the selected room and blocks profile publishing and late revocation', async () => {
  const { deps, grant, writes } = setup({ publish: [herdId] })
  expect(await assistantAccess(deps, 'direct')).toMatchObject({
    result: { herds: [{ name: 'Local AI', canPost: true }] },
  })
  const draft = { agentToken: 'direct', text: 'Test' }
  expect((await publishAsOwner(deps, draft)).status).toBe(403)
  expect((await publishAsOwner(deps, { ...draft, herdId: '!wrong:test' })).status).toBe(403)
  expect(await publishAsOwner(deps, { ...draft, herdId })).toMatchObject({
    result: { author: owner, roomId: herdId, via: { agentUserId: persona } },
  })
  const current = await grant()
  grant
    .mockResolvedValueOnce(current)
    .mockResolvedValueOnce({ ...current, personaRevision: 'changed' })
  expect((await publishAsOwner(deps, { ...draft, herdId })).status).toBe(403)
  expect(writes).toHaveLength(1)
})
it('protects other authors, creator membership, encryption and AI restrictions', async () => {
  const { deps, writes } = setup({ edit: [herdId], moderate: [herdId], members: [herdId] })
  for (const input of [
    { ...commands[1], eventId: '$other' },
    { ...commands[5], eventId: '$own' },
    { ...commands[2], userId: owner },
  ])
    expect(
      (await manageHerd(deps, 'direct', herdCommand.parse({ ...input, herdId }))).status,
    ).toBeGreaterThanOrEqual(400)
  expect(writes).toHaveLength(0)
  for (const f of [
    setup({ publish: [herdId] }, true),
    setup({ publish: [herdId] }, false, false),
    setup({ image: [herdId] }),
  ]) {
    expect(
      (await publishAsOwner(f.deps, { agentToken: 'direct', text: 'Test', herdId })).status,
    ).toBe(403)
    expect(f.writes).toHaveLength(0)
  }
})
