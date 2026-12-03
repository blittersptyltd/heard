import { expect, it } from 'vitest'
import { permittedChat } from './liven-account'
const roles = new Map<string, 'direct' | 'social'>([
  ['d', 'direct'],
  ['s', 'social'],
])
it.each(['direct', 'social'] as const)(
  'honours an existing link when the companion is %s',
  (chat) => {
    const primary = chat === 'direct' ? 's' : 'd'
    const companion = chat === 'direct' ? 'd' : 's'
    const recipients = [
      { agent_id: primary, chat: 'original' as const },
      { agent_id: companion, chat },
    ]
    expect(permittedChat(recipients, 's', roles)).toBe('social')
    expect(permittedChat(recipients, 'd', roles)).toBe('direct')
    expect(
      permittedChat(recipients, companion, new Map([[companion, roles.get(primary)!]])),
    ).toBeUndefined()
    expect(permittedChat(recipients, primary, new Map())).toBeUndefined()
    expect(permittedChat(recipients, 'stranger', new Map([['stranger', 'social']]))).toBeUndefined()
  },
)
it('preserves a single recipient until its owner shares the link', () => {
  const chats = [{ agent_id: 's', chat: 'original' as const }]
  expect(permittedChat(chats, 's', roles)).toBe('social')
  expect(permittedChat(chats, 'd', roles)).toBeUndefined()
})
