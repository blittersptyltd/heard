import { encryptAttachment } from 'matrix-encrypt-attachment'
import { createClient, MatrixEvent, Room, RoomEvent } from 'matrix-js-sdk'

function setClear(event: MatrixEvent, clearEvent: object) {
  // The SDK's test-only decryption injection is private in its type declaration.
  const decrypted = event as unknown as { setClearData(value: unknown): void }
  decrypted.setClearData({ clearEvent })
}

const owner = '@reader:example.test'
export const bot = '@ai.helper:example.test'
export const roomId = '!mirror:example.test'
const channelId = '!controls:example.test'
export function fixture(social = false) {
  const client = createClient({ baseUrl: 'https://example.test', userId: owner, deviceId: 'STORY' })
  const rooms = new Map<string, Room>()
  const clear = new Map<string, object>()
  let serial = 0
  const state = (id: string, type: string, content: object, stateKey = '') =>
    new MatrixEvent({
      room_id: id,
      event_id: `$state-${serial++}`,
      sender: bot,
      type,
      state_key: stateKey,
      content,
    })
  for (const id of [roomId, channelId]) {
    const room = new Room(id, client, owner)
    room.currentState.setStateEvents([
      social
        ? state(id, 'au.heard.group', { kind: 'dm', version: 1, allowAgents: true })
        : state(id, 'au.heard.management', { version: 1, owner }),
      state(id, 'm.room.encryption', { algorithm: 'm.megolm.v1.aes-sha2' }),
      state(id, 'm.room.join_rules', { join_rule: 'invite' }),
      state(id, 'm.room.history_visibility', { history_visibility: 'joined' }),
      ...[owner, bot].map((user) =>
        state(
          id,
          'm.room.member',
          { membership: 'join', displayname: user === owner ? 'You' : 'Hermes' },
          user,
        ),
      ),
      state(
        id,
        'au.heard.management.channel',
        id === roomId
          ? { version: 1, roomId: channelId }
          : { version: 1, owner, conversationId: roomId },
      ),
    ])
    rooms.set(id, room)
  }
  client.getRoom = (id) => rooms.get(id ?? '') ?? null
  client.decryptEventIfNeeded = async (event) => {
    const content = clear.get(event.getId()!)
    if (content) setClear(event, content)
  }
  const push = (id: string, type: string, content: object, eventId?: string) => {
    const wire = {
      event_id: eventId ?? `$mirror-${serial++}`,
      room_id: id,
      sender: bot,
      origin_server_ts: Date.now(),
      type: 'm.room.encrypted',
      content: { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'fixture' },
    }
    const event = new MatrixEvent(wire)
    const decrypted = { type, content, room_id: id, sender: bot }
    clear.set(wire.event_id, decrypted)
    setClear(event, decrypted)
    rooms.get(id)!.getLiveTimeline().getEvents().push(event)
    client.emit(RoomEvent.Timeline, event, rooms.get(id), false, false, {
      liveEvent: true,
      timeline: rooms.get(id)!.getLiveTimeline(),
    })
    return wire
  }
  const snapshot = (history = false) => ({
    version: 1,
    recent: true,
    commit: true,
    session: 'bot',
    epoch: Date.now(),
    startedAt: 1,
    total: history ? 3 : 2,
    rows: [
      ...(history
        ? [
            {
              rowId: 'old',
              role: 'assistant',
              timestamp: 1000,
              text: 'Earlier Desktop reply',
              sourceEventIds: [],
            },
          ]
        : []),
      {
        rowId: 'question',
        role: 'user',
        timestamp: 2000,
        text: 'Question from Desktop',
        sourceEventIds: [],
      },
      {
        rowId: 'answer',
        role: 'assistant',
        timestamp: 3000,
        text: 'The complete saved reply stays here.',
        sourceEventIds: [],
      },
    ],
  })
  push(roomId, 'm.room.message', {
    msgtype: 'm.text',
    body: 'Stored before this reply — malformed link http://[broken stays readable',
  })
  push(channelId, 'au.heard.hermes.live', {
    version: 1,
    session: 'bot',
    text: 'The complete saved reply stays here.',
    active: true,
    phase: 'replying',
    expiresAt: Date.now() + 15000,
  })
  let loaded = false
  client.createMessagesRequest = async () => {
    if (loaded) return { chunk: [], start: 'end', end: undefined } as never
    loaded = true
    const wire = push(roomId, 'au.heard.hermes.mirror', snapshot(true))
    return { chunk: [wire], start: 'history', end: undefined } as never
  }
  client.scrollback = async (room) => {
    room.oldState.paginationToken = null
    return room
  }
  const heard = {
    matrix: client,
    userId: owner,
    deviceId: 'STORY',
    onTyping: () => () => {},
    onDmDeliveryStatus: () => () => {},
    dmDeliveryStatus: () => 'read',
    markDmRead: async () => {},
    setTyping: async () => {},
  }
  return {
    heard,
    conversationHistory(mirror = true) {
      const now = Date.now()
      const rows = Array.from({ length: 70 }, (_, i) => ({
        rowId: String(i),
        role: 'assistant',
        timestamp: now - (70 - i) * 1000,
        text: 'Conversation update ' + (i + 1) + ' from the longer chat history.',
        sourceEventIds: [],
      }))
      if (mirror) {
        push(
          roomId,
          'au.heard.hermes.mirror',
          {
            ...snapshot(),
            rows,
            total: rows.length,
            startedAt: now + 1,
          },
          '$notification',
        )
      } else {
        for (const row of rows)
          push(
            roomId,
            'm.room.message',
            {
              msgtype: 'm.text',
              body: row.text,
            },
            '$ordinary-' + row.rowId,
          )
      }
      push(channelId, 'au.heard.hermes.live', {
        version: 1,
        session: 'bot',
        active: false,
        phase: 'saving',
        text: '',
        expiresAt: now + 15000,
      })
    },
    previewPhoto() {
      push(channelId, 'au.heard.hermes.live', {
        version: 1,
        session: 'bot',
        active: false,
        phase: 'saving',
        text: 'Here is the revised version.\n\nMEDIA:/private/example/photo.png\n\nHow does it look?',
        expiresAt: Date.now() + 15000,
      })
    },
    async savePhoto(followUp = false, early = false) {
      const bytes = await (await fetch('/icon-192.png')).arrayBuffer()
      const { data, info } = await encryptAttachment(bytes)
      const url = URL.createObjectURL(new Blob([data]))
      client.mxcUrlToHttp = () => url
      const recent = snapshot()
      const photo = {
        file: { ...info, url: 'mxc://example.test/result' },
        info: { mimetype: 'image/png', size: bytes.byteLength, w: 192, h: 192 },
      }
      const rows = [
        { ...recent.rows[0], timestamp: Date.now() },
        {
          ...recent.rows[1],
          timestamp: Date.now() + 1,
          rowId: early ? 'preview-' + 'a'.repeat(64) : 'answer',
          text: early ? '' : 'Here is the revised version.\n\n\n\nHow does it look?',
          images: [photo],
        },
      ]
      if (followUp)
        rows.push({
          ...recent.rows[0],
          rowId: 'follow-up',
          timestamp: Date.now() + 2,
          text: 'Another one please',
        })
      push(roomId, 'au.heard.hermes.mirror', { ...recent, rows, total: rows.length })
    },
    savedHistory() {
      const latest = snapshot()
      const earlier = snapshot(true)
      push(roomId, 'au.heard.hermes.mirror', { ...earlier, epoch: latest.epoch - 1 })
      push(roomId, 'au.heard.hermes.mirror', latest)
      push(roomId, 'au.heard.hermes.mirror', {
        version: 1,
        session: 'bot',
        epoch: 1,
        startedAt: 1,
        index: 0,
        rowId: 'tool',
        timestamp: 2500,
        role: 'assistant',
        kind: 'activity',
        text: 'Used terminal',
        sourceEventIds: [],
        part: 0,
        parts: 1,
      })
      push(roomId, 'au.heard.hermes.mirror', {
        version: 1,
        session: 'bot',
        epoch: 1,
        startedAt: 1,
        commit: true,
        total: 1,
      })
      push(channelId, 'au.heard.hermes.live', {
        version: 1,
        session: 'bot',
        text: '',
        active: false,
        phase: 'saving',
        expiresAt: Date.now() + 15000,
      })
    },
    working() {
      push(channelId, 'au.heard.hermes.live', {
        version: 1,
        session: 'bot',
        text: '',
        active: true,
        phase: 'working',
        expiresAt: Date.now() + 15000,
      })
    },
    finish() {
      push(roomId, 'au.heard.hermes.mirror', snapshot())
      push(channelId, 'au.heard.hermes.live', {
        version: 1,
        session: 'bot',
        text: 'The complete saved reply stays here.',
        active: false,
        phase: 'saving',
        expiresAt: Date.now() + 15000,
      })
    },
  }
}
