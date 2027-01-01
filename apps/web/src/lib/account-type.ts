import { z } from 'zod'

// An explicit disclosure, independent of the introduction and its privacy settings.
export const ACCOUNT_TYPE_EVENT = 'au.heard.account_type'
export const declaredAccountType = z.enum(['automated', 'organisation', 'group'])
export type DeclaredAccountType = z.infer<typeof declaredAccountType>
export function readAccountType(value: unknown) {
  return declaredAccountType.safeParse(value).data
}

export type AccountType = DeclaredAccountType | 'ai'

export function actorAccountType(type: string): DeclaredAccountType | undefined {
  if (type === 'Application' || type === 'Service') return 'automated'
  if (type === 'Group') return 'group'
  if (type === 'Organization') return 'organisation'
}

// Only Heard's own reserved namespace identifies a persona. Do not infer AI
// from third-party display names, bios or publishing frequency.
export function accountType(author: string, declared?: AccountType): AccountType | undefined {
  if (/^(?:@|https:\/\/[^/]+\/ap\/)(?:ai|agent)\.[^/:?#]+(?::[^/]+|\/?)$/.test(author)) return 'ai'
  return declared
}

export const accountLabels = {
  ai: 'AI Agent',
  automated: 'Automated',
  organisation: 'Organisation',
  group: 'Group',
}
