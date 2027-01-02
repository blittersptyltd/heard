import { z } from 'zod'
import { heardGroupState, type HeardClient } from '@heard/core'
const RULES = z.object({
  rules: z.string(),
  version: z.string().nullable(),
  accepted: z.boolean(),
  canEdit: z.boolean(),
})
export type GroupRules = z.infer<typeof RULES>
export async function groupRulesRequest(
  heard: HeardClient,
  roomId: string,
  body?: { action: 'save'; rules: string } | { action: 'accept'; version: string },
): Promise<GroupRules> {
  try {
    const response = await fetch(`/api/group-rules?roomId=${encodeURIComponent(roomId)}`, {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
        'Content-Type': 'application/json',
      },
      ...(body ? { body: JSON.stringify({ ...body, roomId }) } : {}),
    })
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw new Error('Could not load community rules.')
    const data = await response.json()
    if (!response.ok)
      throw new Error(
        typeof data.error === 'string' ? data.error : 'Could not load community rules.',
      )
    return RULES.parse(data)
  } catch (error) {
    throw error instanceof Error ? error : new Error('Could not load community rules.')
  }
}
export class GroupRulesRequiredError extends Error {}

export async function requireGroupRules(heard: HeardClient, roomId: string): Promise<void> {
  const result = await groupRulesRequest(heard, roomId)
  if (!result.accepted)
    throw new GroupRulesRequiredError(
      'Read and accept the latest community rules before posting. Open the community to continue.',
    )
}

export async function checkGroupRules(heard: HeardClient, roomId: string): Promise<void> {
  const room = heard.matrix.getRoom(roomId)
  if (room && heardGroupState(room)?.kind === 'shared') await requireGroupRules(heard, roomId)
}
