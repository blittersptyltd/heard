import { loadSession } from './session'
export type LivenMode = 'compact' | 'on-demand'
export type AgentLink = {
  character_id: string
  agent_id: string
  chats?: { agent_id: string; chat: 'original' | 'direct' | 'social' }[]
  mode: LivenMode
  production_allowed?: boolean
  sync_profile: boolean
  last_read: string | null
}
export type LivenAccount =
  | { connected: false }
  | {
      connected: true
      id: string
      access?: 'account' | 'characters'
      production?: boolean
      expired?: boolean
      account: string
      characters: { id: string; name: string }[]
      agents: string[]
      links: AgentLink[]
    }
export async function livenAccount<T>(body?: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/integrations/liven/member', {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: {
      Authorization: 'Bearer ' + (loadSession()?.accessToken ?? ''),
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Liven is unavailable.')
  return data
}
export const pendingLiven = 'heard.liven.account-state'
