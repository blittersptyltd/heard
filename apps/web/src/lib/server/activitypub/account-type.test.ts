import { expect, it } from 'vitest'
import { actorDocument, readProfileActor } from './actors'
import { domain } from './protocol'
import { ACCOUNT_TYPE_EVENT } from '@/lib/account-type'

it('advertises the account declaration without changing actor identity or granting access', async () => {
  const actor = { username: 'river', kind: 'Person' as const, room_id: '!room:test' }
  const owner = '@river:' + domain
  const state = (type: string, content: object, sender = owner) => ({
    type,
    state_key: '',
    content,
    sender,
  })
  for (const [kind, out] of [
    ['organisation', 'Organization'],
    ['automated', 'Service'],
    ['group', 'Group'],
    ['unknown', 'Person'],
  ] as const) {
    for (const sender of [owner, '@other:test']) {
      const result = await readProfileActor(actor, async () =>
        Response.json([
          state('au.heard.group', { kind: 'profile', audience: 'everyone' }),
          state('m.room.history_visibility', { history_visibility: 'world_readable' }),
          state('m.room.join_rules', { join_rule: 'public' }),
          state(ACCOUNT_TYPE_EVENT, { kind }, sender),
        ]),
      )
      expect(actorDocument(actor, result!.profile, 'pem').type).toBe(
        sender === owner ? out : 'Person',
      )
      expect(actor.kind).toBe('Person')
    }
  }
})
