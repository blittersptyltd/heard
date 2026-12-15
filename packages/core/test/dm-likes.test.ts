import { expect, it, vi } from 'vitest'
import { MatrixEvent, type MatrixClient, type Room } from 'matrix-js-sdk'
import { reactions } from '../src/comments.js'
import { dmLikes, dmLikesByMessage, toggleDmLike, HEARD_DM_LIKE_EVENT_TYPE } from '../src/dm.js'

function fixture(kind = 'dm') {
  const message = new MatrixEvent({
    event_id: '$message',
    room_id: '!dm',
    sender: '@other',
    type: 'm.room.message',
    origin_server_ts: 1,
    content: { msgtype: 'm.text', body: 'Hello' },
  })
  message.isEncrypted = () => true
  const events = [message]
  const room = {
    getLiveTimeline: () => ({ getEvents: () => events }),
    getPendingEvents: () => [],
    currentState: { getStateEvents: () => ({ getContent: () => ({ kind }) }) },
    hasEncryptionStateEvent: () => true,
    getMyMembership: () => 'join',
  } as unknown as Room
  const client = {
    getRoom: () => room,
    getUserId: () => '@me',
    sendEvent: vi.fn(async () => ({ event_id: '$like' })),
  } as unknown as MatrixClient
  function like(id: string, ts: number, liked: boolean, sender = '@me', encrypted = true) {
    const event = new MatrixEvent({
      event_id: id,
      room_id: '!dm',
      sender,
      type: HEARD_DM_LIKE_EVENT_TYPE,
      origin_server_ts: ts,
      content: { version: 1, eventId: '$message', liked },
    })
    event.isEncrypted = () => encrypted
    events.push(event)
  }
  return { room, client, events, message, like }
}

it('folds encrypted likes per sender, handles unlike and ignores plaintext or self feedback', () => {
  const f = fixture()
  f.like('$like', 2, true)
  f.like('$duplicate', 3, true)
  f.like('$plaintext', 4, true, '@intruder', false)
  f.like('$self', 4, true, '@other')
  expect(dmLikes(f.room, '$message', '@me')).toEqual({ count: 1, mine: true, userIds: ['@me'] })
  f.like('$unlike', 6, false)
  f.like('$older-like', 5, true)
  expect(dmLikes(f.room, '$message', '@me')).toEqual({ count: 0, mine: false, userIds: [] })
  f.like('$relike', 7, true)
  expect(dmLikes(f.room, '$message', '@me')).toEqual({ count: 1, mine: true, userIds: ['@me'] })
  f.message.isRedacted = () => true
  expect(dmLikes(f.room, '$message', '@me')).toEqual({ count: 0, mine: false, userIds: [] })
})

it('uses encrypted feedback with only a generic public routing hint and toggles the latest state', async () => {
  const f = fixture()
  await toggleDmLike(f.client, '!dm', '$message')
  expect(f.client.sendEvent).toHaveBeenCalledWith('!dm', HEARD_DM_LIKE_EVENT_TYPE, {
    version: 1,
    eventId: '$message',
    liked: true,
    'm.relates_to': { rel_type: 'au.heard.feedback' },
  })
  f.like('$like', 2, true)
  await toggleDmLike(f.client, '!dm', '$message')
  expect(f.client.sendEvent).toHaveBeenLastCalledWith('!dm', HEARD_DM_LIKE_EVENT_TYPE, {
    version: 1,
    eventId: '$message',
    liked: false,
    'm.relates_to': { rel_type: 'au.heard.feedback' },
  })
})

it('rejects missing, own, unencrypted and disconnected targets', async () => {
  const f = fixture()
  await expect(toggleDmLike(f.client, '!dm', '$missing')).rejects.toThrow('received')
  f.message.getSender = () => '@me'
  await expect(toggleDmLike(f.client, '!dm', '$message')).rejects.toThrow('received')
  f.message.getSender = () => '@other'
  f.message.isEncrypted = () => false
  await expect(toggleDmLike(f.client, '!dm', '$message')).rejects.toThrow('received')
  f.room.hasEncryptionStateEvent = () => false
  await expect(toggleDmLike(f.client, '!dm', '$message')).rejects.toThrow('encrypted')
  f.room.hasEncryptionStateEvent = () => true
  f.room.getMyMembership = () => 'leave'
  await expect(toggleDmLike(f.client, '!dm', '$message')).rejects.toThrow('encrypted')
  expect(f.client.sendEvent).not.toHaveBeenCalled()
})

it('counts each person once in reaction lists and omits removed likes', () => {
  const events = [
    { getSender: () => '@me', isRedacted: () => false },
    { getSender: () => '@me', isRedacted: () => false },
    { getSender: () => '@other', isRedacted: () => false },
    { getSender: () => '@removed', isRedacted: () => true },
  ]
  const room = {
    relations: {
      getChildEventsForEvent: () => ({
        getSortedAnnotationsByKey: () => [['❤️', new Set(events)]],
      }),
    },
  } as unknown as Room
  expect(reactions(room, '$post', '@me')).toEqual([
    { key: '❤️', count: 2, mine: true, userIds: ['@me', '@other'] },
  ])
})

it('allows group likes and unlikes while retaining other members likes', async () => {
  const f = fixture('shared')
  f.like('$member-like', 2, true, '@third')
  await toggleDmLike(f.client, '!dm', '$message')
  expect(f.client.sendEvent).toHaveBeenLastCalledWith(
    '!dm',
    HEARD_DM_LIKE_EVENT_TYPE,
    expect.objectContaining({ liked: true }),
  )
  f.like('$my-like', 3, true)
  expect(dmLikes(f.room, '$message', '@me')).toEqual({
    count: 2,
    mine: true,
    userIds: ['@third', '@me'],
  })
  await toggleDmLike(f.client, '!dm', '$message')
  expect(f.client.sendEvent).toHaveBeenLastCalledWith(
    '!dm',
    HEARD_DM_LIKE_EVENT_TYPE,
    expect.objectContaining({ liked: false }),
  )
  f.like('$my-unlike', 4, false)
  expect(dmLikes(f.room, '$message', '@me')).toEqual({ count: 1, mine: false, userIds: ['@third'] })
})

it.each(['profile', 'unknown'])('rejects message likes in %s rooms', async (kind) => {
  const f = fixture(kind)
  await expect(toggleDmLike(f.client, '!dm', '$message')).rejects.toThrow('encrypted')
  expect(f.client.sendEvent).not.toHaveBeenCalled()
})

it('indexes all message feedback with one timeline read and honours target redactions', () => {
  const f = fixture()
  const other = new MatrixEvent({ event_id: '$second', type: 'm.room.message', sender: '@someone' })
  f.events.push(other)
  f.like('$one', 2, true)
  f.like('$two', 3, true, '@third')
  f.events.at(-1)!.getContent().eventId = '$second'
  const reads = vi.spyOn(f.room, 'getLiveTimeline')
  const index = dmLikesByMessage(f.room, '@me')
  expect(reads).toHaveBeenCalledTimes(1)
  expect(index.get('$message')?.mine).toBe(true)
  expect(index.get('$second')).toEqual({ count: 1, mine: false, userIds: ['@third'] })
  other.isRedacted = () => true
  expect(dmLikesByMessage(f.room, '@me').has('$second')).toBe(false)
})
