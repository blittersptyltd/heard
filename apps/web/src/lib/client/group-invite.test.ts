import { describe, expect, it } from 'vitest'
import type { AgentInfo } from '@/lib/client/agents-api'
import { invitableAgents, inviteErrorMessage, resolveInviteTarget } from './group-invite'

const me = '@braddown:heardme.app'
const managed = (
  userId: string,
  displayName: string,
  revokedAt: string | null = null,
): AgentInfo => ({
  userId,
  ownerUserId: me,
  displayName,
  runtimeLabel: '',
  createdAt: '2026-10-01T00:00:00Z',
  revokedAt,
  canPostAsOwner: false,
  postAsOwnerUsesSession: false,
})
const fleet = [
  { userId: '@ai.gav_doyle:heardme.app', displayName: 'Gav Doyle' },
  { userId: '@ai.salem_silva:heardme.app', displayName: 'Salem Silva' },
  { userId: '@ai.tilly_hargreaves:heardme.app', displayName: 'Tilly Hargreaves' },
  { userId: '@ai.kirra_walsh:heardme.app', displayName: 'Kirra Walsh' },
  { userId: '@salem:heardme.app', displayName: 'Salem' },
]

describe('invitableAgents', () => {
  it('offers managed agents and connected AI personas, not humans, revoked or present accounts', () => {
    const list = invitableAgents(
      [
        managed('@agent.braddown.elon:heardme.app', 'Elon'),
        managed('@agent.braddown.old:heardme.app', 'Old', '2026-10-02T00:00:00Z'),
      ],
      fleet,
      new Set(['@ai.kirra_walsh:heardme.app']),
    )
    expect(list.map((a) => [a.displayName, a.source])).toEqual([
      ['Elon', 'managed'],
      ['Gav Doyle', 'connected'],
      ['Salem Silva', 'connected'],
      ['Tilly Hargreaves', 'connected'],
    ])
  })

  it('does not list a managed agent twice', () => {
    const list = invitableAgents(
      [managed('@agent.braddown.steve:heardme.app', 'Steve')],
      [{ userId: '@agent.braddown.steve:heardme.app', displayName: 'Steve' }],
      new Set(),
    )
    expect(list).toHaveLength(1)
  })
})

describe('resolveInviteTarget', () => {
  it('resolves a first name, a bare username or a full username to the one matching persona', () => {
    expect(resolveInviteTarget('tilly', me, fleet)).toBe('@ai.tilly_hargreaves:heardme.app')
    expect(resolveInviteTarget('Tilly', me, fleet)).toBe('@ai.tilly_hargreaves:heardme.app')
    expect(resolveInviteTarget('gav_doyle', me, fleet)).toBe('@ai.gav_doyle:heardme.app')
    expect(resolveInviteTarget('ai.kirra_walsh', me, fleet)).toBe('@ai.kirra_walsh:heardme.app')
  })

  it('prefers an exact username over a name word', () => {
    // "salem" is a person's exact username and a word of Salem Silva's: the exact one wins.
    expect(resolveInviteTarget('salem', me, fleet)).toBe('@salem:heardme.app')
  })

  it('keeps full ids as typed and falls back to the local server for unknown names', () => {
    expect(resolveInviteTarget('@someone:example.org', me, fleet)).toBe('@someone:example.org')
    expect(resolveInviteTarget('nobody', me, fleet)).toBe('@nobody:heardme.app')
    expect(resolveInviteTarget('@nobody', me, fleet)).toBe('@nobody:heardme.app')
    expect(resolveInviteTarget('   ', me, fleet)).toBeNull()
  })

  it('falls back when a name word is ambiguous', () => {
    const twoTillys = [...fleet, { userId: '@tilly.b:heardme.app', displayName: 'Tilly B' }]
    expect(resolveInviteTarget('tilly', me, twoTillys)).toBe('@tilly:heardme.app')
  })
})

describe('inviteErrorMessage', () => {
  it('explains unknown accounts and refusals', () => {
    expect(inviteErrorMessage({ errcode: 'M_NOT_FOUND' }, '@tilly:heardme.app')).toMatch(
      /No Heard account called @tilly:heardme.app/,
    )
    expect(inviteErrorMessage({ errcode: 'M_FORBIDDEN' }, '@x:heardme.app')).toMatch(
      /cannot invite/,
    )
    expect(inviteErrorMessage(new Error('boom'), '@x:heardme.app')).toBeNull()
  })
})
