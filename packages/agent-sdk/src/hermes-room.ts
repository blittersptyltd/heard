import { z } from 'zod'
const stateSchema = z.array(
  z.object({ type: z.string(), state_key: z.string(), content: z.record(z.string(), z.unknown()) }),
)

/** Fail closed on extra invitees, public history, missing metadata or changed participants. */
export function isPrivateControlRoom(raw: unknown, owner: string, bot: string): boolean {
  const parsed = stateSchema.safeParse(raw)
  if (!parsed.success || owner === bot) return false
  const state = parsed.data
  const content = (type: string) =>
    state.find((e) => e.type === type && e.state_key === '')?.content
  if (
    content('m.room.encryption')?.algorithm !== 'm.megolm.v1.aes-sha2' ||
    content('m.room.join_rules')?.join_rule !== 'invite' ||
    !['joined', 'invited'].includes(
      String(content('m.room.history_visibility')?.history_visibility),
    ) ||
    content('au.heard.management')?.owner !== owner ||
    content('au.heard.management')?.version !== 1
  )
    return false
  const members = state.filter(
    (e) => e.type === 'm.room.member' && ['join', 'invite'].includes(String(e.content.membership)),
  )
  return (
    members.length === 2 &&
    members.every((e) => [owner, bot].includes(e.state_key)) &&
    members.some((e) => e.state_key === bot && e.content.membership === 'join') &&
    members.some((e) => e.state_key === owner && e.content.membership === 'join')
  )
}
