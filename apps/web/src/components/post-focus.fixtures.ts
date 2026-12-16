import type { HeardClient } from '@heard/core'
const commentContent = {
  msgtype: 'm.text',
  body: 'Thanks for sharing the details.',
  'm.relates_to': { rel_type: 'm.thread', event_id: '$reading' },
}
const commentEvent = {
  getId: () => '$comment',
  getSender: () => '@sam:local',
  getType: () => 'm.room.message',
  getTs: () => Date.UTC(2026, 10, 26),
  getOriginalContent: () => commentContent,
  getContent: () => commentContent,
  isRedacted: () => false,
  isDecryptionFailure: () => false,
  isEncrypted: () => false,
  replacingEvent: () => null,
  getRelation: () => commentContent['m.relates_to'],
}
const commentEvents = Array.from({ length: 18 }, (_, index) => ({
  ...commentEvent,
  getId: () => `$comment-${index}`,
  getTs: () => Date.UTC(2026, 10, 26) + index * 1000,
  getContent: () => ({
    ...commentContent,
    body: `Comment ${index + 1}: Thanks for sharing the details. There is plenty here to discuss.`,
  }),
  getOriginalContent: () => ({
    ...commentContent,
    body: `Comment ${index + 1}: Thanks for sharing the details. There is plenty here to discuss.`,
  }),
}))
const room = {
  roomId: '!reading:local',
  name: 'Alex',
  currentState: { getStateEvents: () => null, maySendRedactionForEvent: () => false },
  getMember: (id: string) => ({
    name: id === '@sam:local' ? 'Sam' : 'Alex',
    rawDisplayName: id === '@sam:local' ? 'Sam' : 'Alex',
    getMxcAvatarUrl: () => null,
  }),
  getMyMembership: () => 'join',
  findEventById: () => null,
  getLiveTimeline: () => ({ getEvents: () => commentEvents }),
  getPendingEvents: () => [],
  getThread: () => null,
  hasEncryptionStateEvent: () => false,
  getMembers: () => [],
  getJoinedMembers: () => [
    { userId: '@sam:local', name: 'Sam', rawDisplayName: 'Sam', getMxcAvatarUrl: () => null },
  ],
  relations: {
    getChildEventsForEvent: (id: string, type: string) =>
      id === '$reading' && type === 'm.thread' ? { getRelations: () => commentEvents } : null,
  },
}
export const commentFixtureClient = {
  userId: '@reader:local',
  matrix: {
    getAccountData: () => undefined,
    getRoom: () => room,
    getRooms: () => [room],
    getUserId: () => '@reader:local',
    searchUserDirectory: async () => ({ results: [], limited: false }),
    getProfileInfo: async () => ({}),
    mxcUrlToHttp: (url: string) => url,
    getAccessToken: () => '',
    getIgnoredUsers: () => [],
    on: () => {},
    off: () => {},
  },
} as unknown as HeardClient

const agentIds = [
  '@ai.salem_silva:local',
  '@agent.viewer.nova:local',
  '@agent.viewer.an_extremely_long_unavailable_agent_identity:local',
  '@ai.long_display_name:local',
]
const longName = 'A very long chosen display name '.repeat(8).trim()
const agentEvents = commentEvents.map((event, index) => ({
  ...event,
  getSender: () => agentIds[index % agentIds.length],
}))
const agentRoom = {
  ...room,
  getMember: (id: string) =>
    id === agentIds[0]
      ? {
          userId: id,
          name: `Salem Silva (${id})`,
          rawDisplayName: 'Salem Silva',
          getMxcAvatarUrl: () => null,
        }
      : null,
  getLiveTimeline: () => ({ getEvents: () => agentEvents }),
  relations: {
    getChildEventsForEvent: (id: string, type: string) =>
      id === '$reading' && type === 'm.thread' ? { getRelations: () => agentEvents } : null,
  },
}
export const agentCommentFixtureClient = {
  ...commentFixtureClient,
  matrix: {
    ...commentFixtureClient.matrix,
    getRoom: () => agentRoom,
    getRooms: () => [agentRoom],
    getProfileInfo: async (id: string) => {
      if (id === agentIds[1]) return { displayname: 'Nova Cane' }
      if (id === agentIds[3]) return { displayname: longName }
      throw new Error('Profile unavailable')
    },
  },
} as unknown as HeardClient

const ownRoom = {
  ...room,
  currentState: {
    getStateEvents: (type: string) =>
      type === 'm.room.power_levels'
        ? { getContent: () => ({ users: { '@reader:local': 100 } }) }
        : null,
    maySendRedactionForEvent: () => true,
  },
  findEventById: () => ({
    getType: () => 'au.heard.post',
    getSender: () => '@reader:local',
    isRedacted: () => false,
  }),
}
export const ownPostFixtureClient = {
  ...commentFixtureClient,
  matrix: { ...commentFixtureClient.matrix, getRoom: () => ownRoom, getRooms: () => [ownRoom] },
} as unknown as HeardClient
