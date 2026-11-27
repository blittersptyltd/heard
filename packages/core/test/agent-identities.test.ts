import { describe, it, expect, vi } from 'vitest'
import type { MatrixClient } from 'matrix-js-sdk'
import {
  AGENT_IDENTITY_LINKS,
  agentIdentityLinks,
  managedSocialIdentities,
  setAgentIdentityLink,
} from '../src/agent-identities.js'
import { privateAgentChats } from '../src/private-agents.js'
const owner = '@owner:test',
  direct = '@ai.hm_cddafebcbabb0f8c0614:test',
  social = '@ai.nova:test'
function setup() {
  let account: unknown = undefined
  const directMember = {
    userId: direct,
    membership: 'join',
    rawDisplayName: 'Nova',
    events: { member: { getContent: () => ({ 'au.heard.agent': { owner, runtime: 'Hermes' } }) } },
  }
  const socialMember = {
    userId: social,
    membership: 'join',
    rawDisplayName: 'Nova',
    events: { member: { getContent: () => ({ 'au.heard.agent': { owner, runtime: 'Hermes' } }) } },
  }
  const directRoom = {
    roomId: '!direct:test',
    getMyMembership: () => 'join',
    hasEncryptionStateEvent: () => true,
    currentState: {
      getStateEvents: (type: string) =>
        type === 'au.heard.management'
          ? { getContent: () => ({ version: 1, owner }), getSender: () => direct }
          : type === 'm.room.join_rules'
            ? { getContent: () => ({ join_rule: 'invite' }) }
            : null,
    },
    getMembers: () => [{ userId: owner, membership: 'join' }, directMember],
    getJoinedMembers: () => [directMember],
    getMember: () => directMember,
  }
  const socialRoom = {
    roomId: '!social:test',
    getMyMembership: () => 'join',
    currentState: { getStateEvents: () => null },
    getJoinedMembers: () => [socialMember],
    getMember: () => socialMember,
  }
  const setAccountData = vi.fn(async (_: string, value: unknown) => {
    account = value
    return {}
  })
  const client = {
    getUserId: () => owner,
    getRooms: () => [directRoom, socialRoom],
    getAccountData: () => (account ? { getContent: () => account } : undefined),
    getAccountDataFromServer: async () => account,
    setAccountData,
  } as unknown as MatrixClient
  return {
    client,
    setAccountData,
    directRoom,
    socialRoom,
    setStored: (value: unknown) => {
      account = value
    },
  }
}
describe('owner identity links', () => {
  it('links two identities persistently without merging rooms, keys or authority', async () => {
    const { client, setAccountData } = setup()
    const before = privateAgentChats(client)
    await setAgentIdentityLink(client, direct, social)
    expect(setAccountData).toHaveBeenCalledExactlyOnceWith(AGENT_IDENTITY_LINKS, {
      version: 1,
      links: [{ directUserId: direct, socialUserId: social }],
    })
    expect(agentIdentityLinks(client)).toEqual([{ directUserId: direct, socialUserId: social }])
    expect(privateAgentChats(client)).toEqual(before)
    expect(privateAgentChats(client).some((chat) => chat.userId === social)).toBe(false)
    expect(managedSocialIdentities(client).map((identity) => identity.userId)).toEqual([social])
    await setAgentIdentityLink(client, direct, null)
    expect(agentIdentityLinks(client)).toEqual([])
    expect(privateAgentChats(client)).toEqual(before)
  })
  it('does not infer links from matching names or another owner’s metadata', async () => {
    const { client, setAccountData } = setup()
    expect(agentIdentityLinks(client)).toEqual([])
    await expect(setAgentIdentityLink(client, direct, '@ai.someone_else:test')).rejects.toThrow(
      'separate AI persona',
    )
    await expect(setAgentIdentityLink(client, social, direct)).rejects.toThrow(
      'verified Direct Chat',
    )
    await expect(setAgentIdentityLink(client, direct, direct)).rejects.toThrow(
      'separate AI persona',
    )
    expect(setAccountData).not.toHaveBeenCalled()
  })
  it('includes the manager’s connector when room membership has no ownership mark', async () => {
    const { client, socialRoom } = setup()
    vi.spyOn(socialRoom.getMember().events.member, 'getContent').mockReturnValue({} as never)
    expect(managedSocialIdentities(client)).toEqual([])
    expect(managedSocialIdentities(client, [social, direct])).toEqual([
      { userId: social, name: 'Nova', runtime: '' },
    ])
    await setAgentIdentityLink(client, direct, social, [social])
    expect(agentIdentityLinks(client)).toEqual([{ directUserId: direct, socialUserId: social }])
  })
  it('requires a still-valid owner-only direct room', async () => {
    const { client, directRoom, setAccountData } = setup()
    directRoom.hasEncryptionStateEvent = () => false
    await expect(setAgentIdentityLink(client, direct, social)).rejects.toThrow(
      'verified Direct Chat',
    )
    expect(setAccountData).not.toHaveBeenCalled()
  })
  it('does not steal another agent’s persona or overwrite unrelated links', async () => {
    const { client, setStored } = setup()
    const other = { directUserId: '@ai.other_private:test', socialUserId: '@ai.other_public:test' }
    setStored({ version: 1, links: [other] })
    await setAgentIdentityLink(client, direct, social)
    expect(agentIdentityLinks(client)).toEqual([
      other,
      { directUserId: direct, socialUserId: social },
    ])
    setStored({ version: 1, links: [{ ...other, socialUserId: social }] })
    await expect(setAgentIdentityLink(client, direct, social)).rejects.toThrow('already linked')
  })
  it('keeps ambiguous accounts separate regardless of stored order', () => {
    const { client, setStored } = setup()
    const links = [
      { directUserId: direct, socialUserId: social },
      { directUserId: direct, socialUserId: '@ai.other:test' },
    ]
    for (const order of [links, [...links].reverse()]) {
      setStored({ version: 1, links: order })
      expect(agentIdentityLinks(client)).toEqual([])
    }
  })
  it('fails closed on malformed stored links', async () => {
    const { client, setStored, setAccountData } = setup()
    setStored({ version: 2, links: [] })
    expect(agentIdentityLinks(client)).toEqual([])
    await expect(setAgentIdentityLink(client, direct, social)).rejects.toThrow('No changes')
    expect(setAccountData).not.toHaveBeenCalled()
  })
})
