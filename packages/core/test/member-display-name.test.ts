import { describe, expect, it } from 'vitest'
import type { RoomMember } from 'matrix-js-sdk'
import { memberDisplayName } from '../src/connections'

const member = (userId: string, rawDisplayName: string, name = rawDisplayName) =>
  ({ userId, rawDisplayName, name }) as unknown as RoomMember

describe('memberDisplayName', () => {
  it('uses the chosen name, not Matrix disambiguation', () => {
    expect(
      memberDisplayName(
        member('@salem:heardme.app', 'Salem Silva', 'Salem Silva (@salem:heardme.app)'),
      ),
    ).toBe('Salem Silva')
  })
  it('is null when no name was set (Matrix falls back to the user id)', () => {
    expect(memberDisplayName(member('@ann:heardme.app', '@ann:heardme.app'))).toBeNull()
    expect(memberDisplayName(member('@ann:heardme.app', '  '))).toBeNull()
  })
})
