import 'server-only'
import { z } from 'zod'

export const groupRulesInput = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save'),
    roomId: z
      .string()
      .trim()
      .regex(/^![^:]+:.+$/)
      .max(255),
    rules: z.string().trim().max(5000),
  }),
  z.object({
    action: z.literal('accept'),
    roomId: z
      .string()
      .trim()
      .regex(/^![^:]+:.+$/)
      .max(255),
    version: z.string().uuid(),
  }),
])
export interface GroupRulesRecord {
  roomId: string
  owner: string
  rules: string
  version: string
}
export interface GroupRulesDeps {
  read(roomId: string): Promise<GroupRulesRecord | null>
  creator(roomId: string): Promise<string | null>
  accepted(roomId: string, userId: string, version: string): Promise<boolean>
  save(record: GroupRulesRecord): Promise<void>
  accept(roomId: string, userId: string, version: string): Promise<void>
}
export async function readGroupRules(deps: GroupRulesDeps, roomId: string, me: string) {
  const record = await deps.read(roomId)
  const owner = record?.owner ?? (await deps.creator(roomId))
  return {
    rules: record?.rules ?? '',
    version: record?.version ?? null,
    canEdit: owner === me,
    accepted: !record?.rules || owner === me || (await deps.accepted(roomId, me, record.version)),
  }
}
export async function changeGroupRules(
  deps: GroupRulesDeps,
  me: string,
  input: z.infer<typeof groupRulesInput>,
) {
  const current = await deps.read(input.roomId)
  if (input.action === 'save') {
    // Check live membership/creator metadata even when a previous record exists.
    if ((await deps.creator(input.roomId)) !== me)
      throw new Error('Only the group creator can change its rules.')
    if (!current || current.rules !== input.rules)
      await deps.save({
        roomId: input.roomId,
        owner: me,
        rules: input.rules,
        version: crypto.randomUUID(),
      })
  } else {
    if (!current || current.version !== input.version)
      throw new Error('The rules changed. Read the latest rules and accept again.')
    await deps.accept(input.roomId, me, input.version)
  }
  return readGroupRules(deps, input.roomId, me)
}
