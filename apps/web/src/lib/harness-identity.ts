import { isAssistantAccount, isPrivateConnectorAccount } from './agent-role'

export interface HarnessDirectory {
  reportedIds: string[]
  links: { directUserId: string; socialUserId: string }[]
}

/** All rows must belong to the authenticated owner. Ambiguous groups stay separate. */
export function harnessDirectory(
  rows: { user_id: string; harness: string; fingerprint: string }[],
): HarnessDirectory {
  const groups = new Map<string, { direct: string[]; social: string[] }>()
  for (const { user_id, harness, fingerprint } of rows) {
    const key = harness + '/' + fingerprint
    const group = groups.get(key) ?? { direct: [], social: [] }
    if (isPrivateConnectorAccount(user_id) || isAssistantAccount(user_id))
      group.direct.push(user_id)
    else if (user_id.startsWith('@ai.')) group.social.push(user_id)
    groups.set(key, group)
  }
  const links = [...groups.values()].flatMap(({ direct, social }) =>
    direct.length === 1 && social.length === 1
      ? [{ directUserId: direct[0], socialUserId: social[0] }]
      : [],
  )
  return { links, reportedIds: rows.map((row) => row.user_id) }
}
