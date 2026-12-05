import {
  managementControls,
  managementAgentOnline,
  managementConnectionStatus,
  startManagementSession,
  sendManagementAnswer,
} from '../src/management-controls.js'
import { describe, it, expect, vi } from 'vitest'
import { ReceiptType, type Room } from 'matrix-js-sdk'
import { managementProgress, managementMessageStatus } from '../src/management-progress.js'
const now = 100_000
const event = (
  type: string,
  sender: string,
  content: Record<string, unknown>,
  id = '$progress',
  encrypted = true,
) => ({
  getType: () => type,
  getSender: () => sender,
  getContent: () => content,
  getId: () => id,
  isEncrypted: () => encrypted,
  isRedacted: () => false,
  isDecryptionFailure: () => false,
  getTs: () => now - 1000,
})
const source = event(
  'm.room.message',
  '@owner:test',
  { msgtype: 'm.text', body: 'Hello' },
  '$source',
)
const progress = (
  phase = 'working',
  sender = '@bot:test',
  encrypted = true,
  sourceEventId = '$source',
) =>
  event(
    'au.heard.management.progress',
    sender,
    { version: 1, phase, sourceEventId, expiresAt: now + 45_000 },
    '$progress',
    encrypted,
  )
function room(events = [source, progress()], owner = '@owner:test', extra = false) {
  return {
    currentState: {
      getStateEvents: (type: string) =>
        type === 'au.heard.management.channel'
          ? null
          : { getContent: () => ({ version: 1, owner }) },
    },
    hasEncryptionStateEvent: () => true,
    getMembers: () =>
      ['@owner:test', '@bot:test', ...(extra ? ['@other:test'] : [])].map((userId) => ({
        userId,
        membership: 'join',
      })),
    getLiveTimeline: () => ({ getEvents: () => events }),
    getReadReceiptForUserId: () => null,
    compareEventOrdering: () => null,
  } as unknown as Room
}
describe('private management progress', () => {
  it('shows trusted progress and expires an old heartbeat', () => {
    expect(managementProgress(room(), '@owner:test', now)?.phase).toBe('working')
    expect(managementProgress(room(), '@owner:test', now + 60_000)?.phase).toBe('stale')
  })
  it('rejects wrong owner, extra members, unencrypted or spoofed progress', () => {
    expect(managementProgress(room(), '@other:test', now)).toBeNull()
    expect(managementProgress(room(undefined, '@owner:test', true), '@owner:test', now)).toBeNull()
    for (const invalid of [
      progress('working', '@other:test'),
      progress('working', '@bot:test', false),
      progress('working', '@bot:test', true, '$other'),
    ]) {
      expect(managementProgress(room([source, invalid]), '@owner:test', now)?.phase).toBe('waiting')
    }
  })
  it('keeps correlated progress visible when an earlier request replies late', () => {
    const answer = event(
      'm.room.message',
      '@bot:test',
      { msgtype: 'm.text', body: 'Done' },
      '$answer',
    )
    expect(managementProgress(room([source, progress(), answer]), '@owner:test', now)?.phase).toBe(
      'working',
    )
    expect(managementProgress(room([source, answer]), '@owner:test', now)).toBeNull()
  })
  it('clears completed work and does not reuse an older request status', () => {
    expect(managementProgress(room([source, progress('done')]), '@owner:test', now)).toBeNull()
    const newer = event(
      'm.room.message',
      '@owner:test',
      { msgtype: 'm.text', body: 'Next' },
      '$next',
    )
    expect(
      managementProgress(room([source, progress('done'), newer]), '@owner:test', now)?.phase,
    ).toBe('waiting')
  })
})

it('uses correlated Hermes admission and work acknowledgements for message delivery', () => {
  for (const phase of ['received', 'preparing'])
    expect(managementMessageStatus(room([source, progress(phase)]), '@owner:test', '$source')).toBe(
      'Queued',
    )
  expect(
    managementMessageStatus(room([source, progress('reconnecting')]), '@owner:test', '$source'),
  ).toBe('Sending…')
  expect(
    managementMessageStatus(room([source, progress('queued')]), '@owner:test', '$source'),
  ).toBe('Sent')
  expect(
    managementMessageStatus(
      room([source, progress('working'), progress('reconnecting')]),
      '@owner:test',
      '$source',
    ),
  ).toBe('Sent')
  expect(managementMessageStatus(room([source, progress('done')]), '@owner:test', '$source')).toBe(
    'Not confirmed',
  )
  for (const invalid of [
    progress('working', '@other:test'),
    progress('working', '@bot:test', false),
    progress('working', '@bot:test', true, '$other'),
  ])
    expect(managementMessageStatus(room([source, invalid]), '@owner:test', '$source')).toBe(
      'Sending…',
    )
  expect(
    managementMessageStatus(room(undefined, '@owner:test', true), '@owner:test', '$source'),
  ).toBeNull()
})

it('keeps confirmed delivery during tool work and marks a completed reply read', () => {
  expect(
    managementMessageStatus(room([source, progress('replying')]), '@owner:test', '$source'),
  ).toBe('Sent')
  expect(
    managementMessageStatus(
      room([source, progress('replying'), progress('tool')]),
      '@owner:test',
      '$source',
    ),
  ).toBe('Sent')
  expect(
    managementMessageStatus(
      room([source, progress('replying'), progress('done')]),
      '@owner:test',
      '$source',
    ),
  ).toBe('Read')
})

describe('management delivery after a reply', () => {
  const readReceipt = (eventId: string) => ({
    eventId,
    userId: '@bot:test',
    type: ReceiptType.Read,
    data: { ts: now },
  })

  it('uses the partner receipt when progress history is missing or incomplete', () => {
    const answer = event(
      'm.room.message',
      '@bot:test',
      { msgtype: 'm.text', body: 'Good to hear.' },
      '$answer',
    )
    const conversation = room([source, answer])
    const receipt = vi
      .spyOn(conversation, 'getReadReceiptForUserId')
      .mockReturnValue(readReceipt('$source'))
    for (const updates of [[], [progress('received')], [progress('done')]]) {
      expect(managementMessageStatus(conversation, '@owner:test', '$source', room(updates))).toBe(
        'Read',
      )
    }
    expect(receipt).toHaveBeenCalledWith('@bot:test', true, ReceiptType.Read)
  })

  it('updates as a delayed read receipt arrives without requiring another message', () => {
    const conversation = room([source])
    expect(managementMessageStatus(conversation, '@owner:test', '$source')).toBe('Sending…')
    vi.spyOn(conversation, 'getReadReceiptForUserId').mockReturnValue(readReceipt('$source'))
    expect(managementMessageStatus(conversation, '@owner:test', '$source')).toBe('Read')
  })

  it.each([-1, 0, 1, null] as const)(
    'only uses a later receipt with proven timeline ordering (%s)',
    (ordering) => {
      const conversation = room([source])
      vi.spyOn(conversation, 'getReadReceiptForUserId').mockReturnValue(readReceipt('$other'))
      vi.spyOn(conversation, 'compareEventOrdering').mockReturnValue(ordering)
      expect(managementMessageStatus(conversation, '@owner:test', '$source')).toBe(
        ordering === -1 ? 'Read' : 'Sending…',
      )
    },
  )

  it('does not treat an unrelated reply or an owner receipt as confirmation', () => {
    const answer = event(
      'm.room.message',
      '@bot:test',
      { msgtype: 'm.text', body: 'Earlier task finished.' },
      '$answer',
    )
    const conversation = room([source, answer])
    vi.spyOn(conversation, 'getReadReceiptForUserId').mockImplementation((userId) =>
      userId === '@owner:test' ? readReceipt('$source') : null,
    )
    expect(managementMessageStatus(conversation, '@owner:test', '$source')).toBe('Sending…')
  })
})

it('accepts only fresh encrypted controls from the private partner', () => {
  const snapshot = {
    version: 1,
    expiresAt: now + 45000,
    commands: [{ name: 'status', description: 'Status' }],
    approvals: [],
  }
  const valid = event('au.heard.management.controls', '@bot:test', snapshot)
  expect(managementControls(room([valid]), '@owner:test', now)?.commands[0]?.name).toBe('status')
  expect(managementControls(room([valid]), '@owner:test', now + 60000)).toBeNull()
  expect(managementControls(room([valid], '@owner:test', true), '@owner:test', now)).toBeNull()
  for (const invalid of [
    event('au.heard.management.controls', '@other:test', snapshot),
    event('au.heard.management.controls', '@bot:test', snapshot, '$c', false),
  ]) {
    expect(managementControls(room([invalid]), '@owner:test', now)).toBeNull()
  }
  const cleared = event('au.heard.management.controls', '@bot:test', { ...snapshot, commands: [] })
  expect(managementControls(room([valid, cleared]), '@owner:test', now)?.commands).toEqual([])
})

it('reads correlated progress and controls from the separate channel while keeping messages in the chat', () => {
  const conversation = room([source])
  const channel = room([progress('replying')])
  expect(managementProgress(conversation, '@owner:test', now, channel)?.phase).toBe('replying')
  expect(managementMessageStatus(conversation, '@owner:test', '$source', channel)).toBe('Sent')
  const snapshot = event('au.heard.management.controls', '@bot:test', {
    version: 1,
    expiresAt: now + 60_000,
    commands: [{ name: 'status', description: 'Status' }],
    approvals: [],
  })
  expect(
    managementControls(conversation, '@owner:test', now, room([snapshot]))?.commands[0]?.name,
  ).toBe('status')
  expect(managementControls(conversation, '@owner:test', now)).toBeNull()
})

it('confirms admission and execution without mistaking local receipt or uncertainty for delivery', () => {
  for (const phase of [
    'queued',
    'working',
    'searching',
    'reading',
    'tool',
    'approval',
    'input',
    'replying',
  ]) {
    expect(managementMessageStatus(room([source, progress(phase)]), '@owner:test', '$source')).toBe(
      'Sent',
    )
    expect(
      managementMessageStatus(
        room([source, progress(phase), progress('reconnecting')]),
        '@owner:test',
        '$source',
      ),
    ).toBe('Sent')
  }
  for (const phase of ['uncertain', 'reconnecting'])
    expect(managementMessageStatus(room([source, progress(phase)]), '@owner:test', '$source')).toBe(
      'Sending…',
    )
  expect(
    managementMessageStatus(
      room([source, progress('queued'), progress('done')]),
      '@owner:test',
      '$source',
    ),
  ).toBe('Sent')
})

it('sends a fresh-session action only with fresh trusted session controls', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    const conversation = room([
      event('au.heard.management.controls', '@bot:test', {
        version: 1,
        expiresAt: now + 60000,
        commands: [],
        approvals: [],
        session: { id: 'current', canStartFresh: true, resetMode: 'in_place' },
      }),
    ])
    const sendMessage = vi.fn(async () => ({ event_id: '$reset' }))
    const client = {
      getUserId: () => '@owner:test',
      getRoom: () => conversation,
      sendMessage,
    } as never
    expect(
      await startManagementSession(client, '!room:test', 'current', '  Keep this goal  '),
    ).toBe('$reset')
    expect(sendMessage).toHaveBeenCalledWith(
      '!room:test',
      expect.objectContaining({
        'au.heard.session': { expectedSession: 'current', summary: 'Keep this goal' },
      }),
    )
    await expect(startManagementSession(client, '!room:test', 'old', '')).rejects.toThrow()
    await expect(
      startManagementSession(client, '!room:test', 'current', 'x'.repeat(4001)),
    ).rejects.toThrow()
    expect(sendMessage).toHaveBeenCalledTimes(1)
  } finally {
    clock.mockRestore()
  }
})

it('sends answers only for a fresh encrypted question in the bound session', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    const snapshot = {
      version: 1,
      expiresAt: now + 60000,
      commands: [],
      approvals: [],
      session: { id: 'current', canStartFresh: true, resetMode: 'in_place' },
      questions: [
        { id: 'q1', generation: 2, question: 'Which?', choices: ['One'], multiSelect: false },
      ],
    }
    let conversation = room([event('au.heard.management.controls', '@bot:test', snapshot)])
    const sendMessage = vi.fn(async () => ({ event_id: '$reset' }))
    const client = {
      getUserId: () => '@owner:test',
      getRoom: () => conversation,
      sendMessage,
    } as never
    const answer = { sessionId: 'current', id: 'q1', generation: 2, answer: ' One ' }
    await sendManagementAnswer(client, '!room:test', answer)
    expect(sendMessage).toHaveBeenCalledWith(
      '!room:test',
      expect.objectContaining({
        body: 'One',
        'au.heard.approval': { ...answer, answer: 'One' },
      }),
    )
    for (const change of [
      { sessionId: 'old' },
      { generation: 1 },
      { id: 'gone' },
      { answer: 'x'.repeat(16001) },
    ])
      await expect(
        sendManagementAnswer(client, '!room:test', { ...answer, ...change }),
      ).rejects.toThrow()
    conversation = room([event('au.heard.management.controls', '@bot:test', snapshot, '$p', false)])
    await expect(sendManagementAnswer(client, '!room:test', answer)).rejects.toThrow()
    conversation = room([event('au.heard.management.controls', '@stranger:test', snapshot)])
    await expect(sendManagementAnswer(client, '!room:test', answer)).rejects.toThrow()
    expect(sendMessage).toHaveBeenCalledTimes(1)
  } finally {
    clock.mockRestore()
  }
})

describe('management connection badge', () => {
  const bot = '@bot:test',
    owner = '@owner:test'
  const snapshot = { version: 1, recent: true, commit: true, epoch: now - 1500 }
  it('recognises a current mirror even when commands expire and the last chat row is old', () => {
    const current = room([event('au.heard.hermes.mirror', bot, { ...snapshot, rows: [] })])
    expect(managementControls(current, owner, now)).toBeNull()
    expect(managementAgentOnline(current, owner, now)).toBe(true)
    expect(managementAgentOnline(current, owner, now + 60_000)).toBe(false)
  })
  it('identifies a device decryption failure only for recent encrypted activity from the bound agent', () => {
    const failed = { ...event('m.room.encrypted', bot, {}), isDecryptionFailure: () => true }
    expect(managementConnectionStatus(room([failed]), owner, now)).toBe('decryption')
    expect(managementConnectionStatus(room([]), owner, now, room([failed]))).toBe('decryption')
    expect(managementConnectionStatus(room([failed]), owner, now + 61_000)).toBe('offline')
    expect(managementConnectionStatus(room([failed], owner, true), owner, now)).toBe('unknown')
    expect(
      managementConnectionStatus(room([{ ...failed, getSender: () => owner }]), owner, now),
    ).toBe('offline')
    expect(
      managementConnectionStatus(
        room([failed, event('m.room.message', bot, { msgtype: 'm.text' })]),
        owner,
        now,
      ),
    ).toBe('online')
  })
  it('counts an encrypted agent reply and rejects outgoing, untrusted or replayed activity', () => {
    const reply = event('m.room.message', bot, { msgtype: 'm.text', body: 'OK' })
    expect(managementAgentOnline(room([reply]), owner, now)).toBe(true)
    for (const invalid of [
      source,
      event('m.room.message', '@other:test', { msgtype: 'm.text' }),
      { ...reply, isEncrypted: () => false },
      { ...reply, isRedacted: () => true },
      { ...reply, isDecryptionFailure: () => true },
      { ...reply, getTs: () => now + 15_000 },
      event('au.heard.hermes.mirror', bot, { ...snapshot, epoch: now - 70_000 }),
      event('au.heard.hermes.mirror', bot, { ...snapshot, recent: false }),
    ])
      expect(managementAgentOnline(room([invalid]), owner, now)).toBe(false)
    expect(managementAgentOnline(room([reply], owner, true), owner, now)).toBe(false)
  })
})

it('clears stale Hermes progress only for a saved reply to the same request', () => {
  const snapshot = (sourceId: string) =>
    event('au.heard.hermes.mirror', '@bot:test', {
      version: 1,
      commit: true,
      recent: true,
      session: 'bot',
      epoch: now,
      startedAt: 1,
      total: 1,
      rows: [
        { role: 'assistant', text: 'Done', rowId: '1', timestamp: now, sourceEventIds: [sourceId] },
      ],
    })
  const stale = now + 60000
  expect(
    managementProgress(room([source, progress(), snapshot('$source')]), '@owner:test', stale),
  ).toBeNull()
  expect(
    managementProgress(room([source, progress(), snapshot('$other')]), '@owner:test', stale)?.phase,
  ).toBe('stale')
})
