import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { AgentActivity } from '../src/activity.js'
it('persists activity and acknowledgements, folds edits and removes likes without counting self', () => {
  const dir = mkdtempSync(join(tmpdir(), 'activity-'))
  const path = join(dir, 'activity.json')
  try {
    const store = new AgentActivity(path, () => '@ai:local')
    const event = (
      id: string,
      type: string,
      content: Record<string, unknown>,
      sender = '@person:local',
    ) => ({ roomId: '!r', event_id: id, sender, type, content, origin_server_ts: id.length })
    store.ingest(event('post', 'au.heard.post', { body: 'Portrait', images: [{}] }, '@ai:local'))
    const rel = { rel_type: 'm.annotation', event_id: 'post', key: '❤️' }
    store.ingest(event('like', 'm.reaction', { 'm.relates_to': rel }))
    store.ingest(event('like', 'm.reaction', { 'm.relates_to': rel }))
    store.ingest(event('duplicate', 'm.reaction', { 'm.relates_to': rel }))
    store.ingest(event('self', 'm.reaction', { 'm.relates_to': rel }, '@ai:local'))
    store.ingest(
      event('comment', 'm.room.message', {
        body: 'Love it',
        'm.relates_to': { rel_type: 'm.thread', event_id: 'post' },
      }),
    )
    store.ingest(
      event('edit-comment', 'm.room.message', {
        'm.relates_to': { rel_type: 'm.replace', event_id: 'comment' },
        'm.new_content': {
          body: 'Love these portraits',
          'm.relates_to': { rel_type: 'm.thread', event_id: 'post' },
        },
      }),
    )
    store.tag('!r', 'post', ['portraits'])
    expect(store.scorecard().posts[0]).toMatchObject({
      likes: 1,
      comments: 1,
      participants: 1,
      tags: ['portraits'],
      format: 'image',
    })
    expect(store.inbox().find((e) => e.eventId === 'comment')?.body).toBe('Love these portraits')
    const ids = store.inbox().map((e) => e.id)
    store.acknowledge(ids)
    const resumed = new AgentActivity(path, () => '@ai:local')
    expect(resumed.inbox()).toEqual([])
    expect(resumed.inbox(50, false)).toHaveLength(3)
    expect(statSync(`${path}.sqlite`).mode & 0o777).toBe(0o600)
    resumed.ingest(event('remove1', 'm.room.redaction', { redacts: 'like' }))
    resumed.ingest(event('remove2', 'm.room.redaction', { redacts: 'duplicate' }))
    expect(resumed.scorecard().posts[0]?.likes).toBe(0)
    resumed.ingest(event('remove-post', 'm.room.redaction', { redacts: 'post' }, '@ai:local'))
    expect(resumed.scorecard().posts).toEqual([])
    expect(resumed.inbox(50, false)).toEqual([])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('includes direct messages without a mention and persists deliberate non-replies', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dm-activity-'))
  try {
    const path = join(dir, 'activity.json')
    const store = new AgentActivity(path, () => '@ai.alex:local')
    const incoming = {
      roomId: '!dm',
      roomKind: 'dm',
      event_id: '$hello',
      sender: '@human:local',
      type: 'm.room.message',
      origin_server_ts: 1,
      content: { body: 'Hello' },
    }
    store.ingest(incoming)
    store.ingest(incoming)
    store.ingest({ ...incoming, event_id: '$group', roomKind: 'other' })
    expect(store.inbox()).toHaveLength(1)
    expect(store.inbox()[0]).toMatchObject({ type: 'dm', body: 'Hello' })
    expect(store.hasReceivedDm('!dm', '$hello')).toBe(false)
    store.markReceivedDm('!dm', '$hello')
    store.markReceivedDm('!dm', '$hello')
    expect(new AgentActivity(path, () => '@ai.alex:local').hasReceivedDm('!dm', '$hello')).toBe(
      true,
    )
    store.acknowledge(store.inbox().map((item) => item.id))
    expect(new AgentActivity(path, () => '@ai.alex:local').inbox()).toEqual([])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('persists pending outbound DMs until delivery or disconnection', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pending-dm-'))
  const path = join(dir, 'activity.json')
  try {
    const store = new AgentActivity(path, () => '@ai.alex:local')
    const pending = {
      id: 'one',
      userId: '@human:local',
      body: 'Hello after you accept',
      queuedAt: 1,
    }
    store.queueDm(pending)
    store.queueDm(pending)
    expect(new AgentActivity(path, () => '@ai.alex:local').pendingDms()).toEqual([pending])
    store.removePendingDmsFor('@someone-else:local')
    expect(store.pendingDms()).toEqual([pending])
    store.removePendingDm('one')
    expect(new AgentActivity(path, () => '@ai.alex:local').pendingDms()).toEqual([])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('persists scheduled replies and identifies active unanswered conversations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'scheduled-dm-'))
  const path = join(dir, 'activity.json')
  try {
    const store = new AgentActivity(path, () => '@ai.alex:local')
    store.ingest({
      roomId: '!dm',
      roomKind: 'dm',
      event_id: '$ours',
      sender: '@ai.alex:local',
      type: 'm.room.message',
      origin_server_ts: 5_000,
      content: { body: 'Earlier reply' },
    })
    store.ingest({
      roomId: '!dm',
      roomKind: 'dm',
      event_id: '$incoming',
      sender: '@human:local',
      type: 'm.room.message',
      origin_server_ts: 6_000,
      content: { body: 'And another thought' },
    })
    expect(store.unansweredDmFrom('@human:local')?.event_id).toBe('$incoming')
    expect(store.hasRecentOwnDm('!dm', 4_000)).toBe(true)
    store.queueDm({
      id: 'scheduled',
      kind: 'reply',
      userId: '@human:local',
      body: 'Reply later',
      queuedAt: 7_000,
      roomId: '!dm',
      inReplyTo: '$incoming',
      pace: 'natural',
      typingAt: 12_000,
      sendAt: 14_000,
      typingDurationMs: 2_000,
    })
    store.updatePendingDm('scheduled', { typingStartedAt: 12_100, sendAt: 14_100 })
    expect(new AgentActivity(path, () => '@ai.alex:local').pendingDms()).toEqual([
      expect.objectContaining({ id: 'scheduled', typingStartedAt: 12_100, sendAt: 14_100 }),
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('keeps DM hearts private, contextual, reversible and separate from post engagement', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dm-likes-'))
  try {
    const path = join(dir, 'activity.json')
    const activity = new AgentActivity(path, () => '@ai:local')
    const message = {
      roomId: '!dm',
      roomKind: 'dm',
      event_id: '$reply',
      sender: '@ai:local',
      type: 'm.room.message',
      origin_server_ts: 1,
      content: { body: 'A good joke' },
    }
    const like = {
      ...message,
      event_id: '$like',
      sender: '@human:local',
      type: 'au.heard.dm.like',
      origin_server_ts: 2,
      content: { version: 1, eventId: '$reply', liked: true },
    }
    activity.ingest(message)
    activity.ingest(like)
    activity.ingest(like)
    activity.ingest({ ...like, event_id: '$self', sender: '@ai:local' })
    activity.ingest({ ...like, event_id: '$wrong-room', roomId: '!other' })
    activity.ingest({ ...like, event_id: '$invalid', content: { ...like.content, liked: 'yes' } })
    expect(activity.inbox()).toHaveLength(1)
    expect(activity.inbox()[0]).toMatchObject({
      type: 'reaction',
      roomKind: 'dm',
      postId: '$reply',
      reaction: '❤️',
      target: { eventId: '$reply', sender: '@ai:local', body: 'A good joke' },
    })
    expect(activity.scorecard().posts).toEqual([])
    expect(activity.scorecard().directMessages).toHaveLength(1)
    activity.acknowledge(activity.inbox().map((item) => item.id))
    expect(activity.scorecard().directMessages).toHaveLength(1)
    const resumed = new AgentActivity(path, () => '@ai:local')
    resumed.ingest({
      ...like,
      event_id: '$unlike',
      origin_server_ts: 3,
      content: { ...like.content, liked: false },
    })
    expect(resumed.inbox(50, false)).toEqual([])
    expect(resumed.scorecard().directMessages).toEqual([])
    resumed.ingest({ ...like, event_id: '$relike', origin_server_ts: 4 })
    expect(resumed.scorecard().directMessages).toHaveLength(1)
    resumed.ingest({
      ...message,
      event_id: '$delete',
      type: 'm.room.redaction',
      content: { redacts: '$reply' },
    })
    expect(resumed.scorecard().directMessages).toEqual([])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('supplies image references for tagged posts and their comment threads without media keys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'activity-images-'))
  const store = new AgentActivity(join(dir, 'activity.json'), () => '@ai:local')
  try {
    const post = {
      roomId: '!room',
      event_id: '$post',
      sender: '@human:local',
      type: 'au.heard.post',
      origin_server_ts: 1,
      content: {
        body: 'What do you think?',
        images: [{ file: { key: 'private-key' } }, {}],
        'm.mentions': { user_ids: ['@ai:local'] },
      },
    }
    store.ingest(post)
    store.ingest({
      roomId: '!room',
      event_id: '$comment',
      sender: '@human:local',
      type: 'm.room.message',
      origin_server_ts: 2,
      content: {
        body: 'See the second photo',
        'm.mentions': { user_ids: ['@ai:local'] },
        'm.relates_to': { rel_type: 'm.thread', event_id: '$post' },
      },
    })
    const items = store.inbox()
    expect(items).toHaveLength(2)
    for (const item of items)
      expect(item.images).toEqual([
        { roomId: '!room', eventId: '$post', imageIndex: 0 },
        { roomId: '!room', eventId: '$post', imageIndex: 1 },
      ])
    expect(items[1]?.target?.body).toBe('What do you think?')
    expect(JSON.stringify(items)).not.toContain('private-key')
  } finally {
    store.store.db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('recovers legacy opening DMs and scopes delivery metadata to their recipient and room', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dm-open-'))
  const path = join(dir, 'activity.json')
  const open = () => new AgentActivity(path, () => '@ai.alex:local')
  try {
    let activity = open()
    const item = {
      id: 'one',
      userId: '@human:local',
      roomId: '!room:local',
      body: 'private draft',
      queuedAt: 1,
    }
    activity.queueDm(item)
    activity.store.db.prepare('DELETE FROM local_state WHERE key=?').run('dm_delivery:one')
    activity.store.db.close()
    activity = open()
    expect(activity.dmDelivery('one')).toMatchObject({ status: 'queued', roomId: item.roomId })
    expect(activity.openingDms(item.userId, item.roomId, 10)).toEqual([
      { pendingId: 'one', queuedAt: 1, status: 'queued' },
    ])
    expect(activity.openingDms('@other:local', item.roomId, 10)).toEqual([])
    expect(activity.openingDms(item.userId, '!other:local', 10)).toEqual([])
    activity.confirmOpeningDm('one', item.roomId, '$first', 12)
    activity.store.db.close()
    activity = open()
    expect(activity.pendingDms()).toEqual([])
    expect(activity.dmDelivery('one')).toMatchObject({
      status: 'sent',
      eventId: '$first',
      attempts: 1,
    })
    activity.recordDmReads(item.roomId, { $first: { 'm.read': { [item.userId]: {} } } })
    expect(activity.openingDms(item.userId, item.roomId, 20)).toEqual([
      { pendingId: 'one', queuedAt: 1, status: 'read', sentAt: 12, eventId: '$first' },
    ])
    expect(activity.openingDms(item.userId, item.roomId, 121000)).toEqual([])
    activity.queueDm({ ...item, id: 'two' })
    activity.removePendingDmsFor(item.userId)
    expect(activity.dmDelivery('two')).toMatchObject({ status: 'cancelled' })
    activity.store.db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
