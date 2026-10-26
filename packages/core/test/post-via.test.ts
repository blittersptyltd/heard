import { describe, expect, it } from 'vitest'
import { EventType, MatrixEvent, type Room } from 'matrix-js-sdk'
import { HEARD_POST_EVENT_TYPE } from '../src/constants.js'
import { toHeardPost, viaFromContent } from '../src/posts.js'

function room(power: Record<string, number>): Room {
  return {
    roomId: '!room:localhost',
    getLiveTimeline: () => ({ getEvents: () => [] }),
    getPendingEvents: () => [],
    currentState: {
      getStateEvents: (type: string) => {
        if (type !== EventType.RoomPowerLevels) return null
        return { getContent: () => ({ users: power, users_default: 0 }) }
      },
    },
  } as unknown as Room
}

function post(content: Record<string, unknown>, sender = '@brad:localhost'): MatrixEvent {
  return new MatrixEvent({
    type: HEARD_POST_EVENT_TYPE,
    sender,
    event_id: '$evt',
    origin_server_ts: 1_700_000_000_000,
    content,
  })
}

describe('post via', () => {
  it('keeps a via chip when the agent user id is a Matrix id', () => {
    expect(
      viaFromContent({
        via: { agentUserId: '@agent.brad.elon:localhost', displayName: '  Elon  ' },
      }),
    ).toEqual({ agentUserId: '@agent.brad.elon:localhost', displayName: 'Elon' })
    expect(viaFromContent({})).toBeUndefined()
    expect(viaFromContent({ via: { agentUserId: 'elon' } })).toBeUndefined()
    expect(
      viaFromContent({ via: { agentUserId: '@agent.brad.elon:localhost', displayName: '   ' } }),
    ).toEqual({
      agentUserId: '@agent.brad.elon:localhost',
    })
  })

  it('surfaces via on a post whose sender is the owner', () => {
    const heard = toHeardPost(
      room({ '@brad:localhost': 100 }),
      post({
        body: 'morning',
        version: 1,
        via: { agentUserId: '@agent.brad.elon:localhost', displayName: 'Elon' },
      }),
    )
    expect(heard).toMatchObject({
      author: '@brad:localhost',
      body: 'morning',
      via: { agentUserId: '@agent.brad.elon:localhost', displayName: 'Elon' },
    })
  })

  it('drops a post from a sender below the post power level, via or not', () => {
    const heard = toHeardPost(
      room({ '@brad:localhost': 100 }),
      post(
        { body: 'sneaky', version: 1, via: { agentUserId: '@agent.brad.elon:localhost' } },
        '@agent.brad.elon:localhost',
      ),
    )
    expect(heard).toBeNull()
  })
})
