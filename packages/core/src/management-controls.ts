import { managementChannel } from './management-channel.js'
import { z } from 'zod'
import type { Room, MatrixClient } from 'matrix-js-sdk'

export const managementControlsSchema = z.object({
  version: z.literal(1),
  expiresAt: z.number().int().positive(),
  commands: z
    .array(
      z.object({
        name: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
        description: z.string().max(300),
      }),
    )
    .max(300),
  approvals: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        generation: z.number().int().nonnegative(),
        description: z.string().max(4000),
        choices: z.array(z.enum(['once', 'deny'])).max(2),
      }),
    )
    .max(20),
})
export type ManagementControls = z.infer<typeof managementControlsSchema>

/** Only fresh encrypted snapshots from the bound partner in the owner's two-person room. */
export function managementControls(
  room: Room,
  owner: string,
  now = Date.now(),
  channel?: Room | null,
): ManagementControls | null {
  const meta = room.currentState.getStateEvents('au.heard.management', '')?.getContent()
  if (meta?.version !== 1 || meta.owner !== owner || !room.hasEncryptionStateEvent()) return null
  const members = room.getMembers().filter((m) => ['join', 'invite'].includes(m.membership ?? ''))
  if (
    members.length !== 2 ||
    members.some((m) => m.membership !== 'join') ||
    !members.some((m) => m.userId === owner)
  )
    return null
  const partner = members.find((m) => m.userId !== owner)!.userId
  const event = [...(channel ?? room).getLiveTimeline().getEvents()]
    .reverse()
    .find(
      (e) =>
        e.getType() === 'au.heard.management.controls' &&
        e.getSender() === partner &&
        e.isEncrypted() &&
        !e.isDecryptionFailure() &&
        !e.isRedacted(),
    )
  if (!event || event.getTs() > now + 10_000 || event.getTs() < now - 60_000) return null
  const parsed = managementControlsSchema.safeParse(event.getContent())
  return parsed.success && parsed.data.expiresAt > now && parsed.data.expiresAt <= now + 70_000
    ? parsed.data
    : null
}

export const managementApprovalSchema = z.object({
  id: z.string().min(1).max(200),
  generation: z.number().int().nonnegative(),
  choice: z.enum(['once', 'deny']),
})
export async function sendManagementApproval(
  client: MatrixClient,
  roomId: string,
  input: z.infer<typeof managementApprovalSchema>,
) {
  const action = managementApprovalSchema.parse(input)
  const room = client.getRoom(roomId)
  const owner = client.getUserId()
  const pending =
    room && owner
      ? managementControls(
          room,
          owner,
          Date.now(),
          managementChannel(client, room, owner),
        )?.approvals.find(
          (p) =>
            p.id === action.id &&
            p.generation === action.generation &&
            p.choices.includes(action.choice),
        )
      : null
  if (!pending) throw new Error('This approval is no longer available.')
  await client.sendMessage(roomId, {
    msgtype: 'm.text',
    body: action.choice === 'once' ? 'Approve once' : 'Decline',
    'au.heard.approval': action,
  } as never)
}
