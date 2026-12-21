import type { MatrixClient } from 'matrix-bot-sdk'
import { isPrivateControlRoom } from './hermes-room.js'

const CHANNEL = 'au.heard.management.channel'

/** Separate encrypted room: never append transient controls to the conversation. */
export async function ensureHermesChannel(
  client: MatrixClient,
  conversationId: string,
  owner: string,
  bot: string,
): Promise<string> {
  const state = await client.getRoomState(conversationId)
  if (!isPrivateControlRoom(state, owner, bot)) throw new Error('Management access changed')
  const link = state.find((e) => e.type === CHANNEL && e.state_key === '')
  if (link) {
    if (
      link.sender !== bot ||
      link.content?.version !== 1 ||
      typeof link.content.roomId !== 'string'
    )
      throw new Error('Invalid control channel')
    return link.content.roomId
  }
  // Recover an already-created room if publishing its link failed during a previous start.
  let id: string | undefined
  for (const room of await client.getJoinedRooms()) {
    if (room === conversationId) continue
    const events = await client.getRoomState(room)
    const binding = events.find((e) => e.type === CHANNEL && e.state_key === '')
    if (
      binding?.sender === bot &&
      binding.content?.conversationId === conversationId &&
      binding.content?.owner === owner
    ) {
      id = room
      break
    }
  }
  if (!id)
    id = await client.createRoom({
      visibility: 'private',
      preset: 'private_chat',
      invite: [owner],
      initial_state: [
        {
          type: 'm.room.encryption',
          state_key: '',
          content: { algorithm: 'm.megolm.v1.aes-sha2' },
        },
        {
          type: 'm.room.history_visibility',
          state_key: '',
          content: { history_visibility: 'invited' },
        },
        { type: 'au.heard.management', state_key: '', content: { version: 1, owner } },
        { type: CHANNEL, state_key: '', content: { version: 1, owner, conversationId } },
      ],
      power_level_content_override: {
        // Matrix assigns creator power. Room v12 forbids an explicit creator entry.
        users_default: 0,
        events_default: 0,
        state_default: 100,
        invite: 100,
        kick: 100,
        ban: 100,
        redact: 100,
      },
    })
  await client.sendStateEvent(conversationId, CHANNEL, '', { version: 1, roomId: id })
  return id
}

export async function publishHermesChannel(
  client: MatrixClient,
  conversationId: string,
  channelId: string,
  owner: string,
  bot: string,
  type: string,
  content: object,
) {
  const [source, target] = await Promise.all([
    client.getRoomState(conversationId),
    client.getRoomState(channelId),
  ])
  const link = source.find((e) => e.type === CHANNEL && e.state_key === '')
  const binding = target.find((e) => e.type === CHANNEL && e.state_key === '')
  if (
    !isPrivateControlRoom(source, owner, bot) ||
    !isPrivateControlRoom(target, owner, bot) ||
    link?.sender !== bot ||
    link.content?.roomId !== channelId ||
    binding?.sender !== bot ||
    binding.content?.conversationId !== conversationId
  )
    throw new Error('Control channel unavailable')
  if (!client.crypto || !(await client.crypto.isRoomEncrypted(channelId)))
    throw new Error('Control channel encryption unavailable')
  await client.sendEvent(channelId, type, content)
}
