import type { HeardClient } from '@heard/core'

export interface AgentInfo {
  userId: string
  ownerUserId: string
  displayName: string
  runtimeLabel: string
  createdAt: string
  revokedAt: string | null
  canPostInAnyHerd?: boolean
  herdImageIds?: string[]
  ownerHerdIds?: string[]
  canUpdateOwnerProfile?: boolean
  canPostAsOwner: boolean
  /** True when posting as the owner reuses this browser session. */
  postAsOwnerUsesSession: boolean
}

async function call<T>(heard: HeardClient, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
      ...(init.headers ?? {}),
    },
  })
  const json = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(json.error ?? `http_${res.status}`)
  return json
}

import type { HerdGrants } from '../herd-permissions'
export type ImageSelection = {
  canPostAsOwner?: boolean
  permissions?: HerdGrants
  available: boolean
  changed?: boolean
  roomIds: string[]
  revision: string | null
}
const imagesUrl = (user: string) => '/api/agents/' + encodeURIComponent(user) + '/herd-images'
export const agentsApi = {
  imageSelection: (heard: HeardClient, user: string) =>
    call<ImageSelection>(heard, imagesUrl(user)),
  saveHerdPermissions: (
    heard: HeardClient,
    user: string,
    { image: roomIds = [], ...permissions }: HerdGrants,
    revision: string | null,
    canPostAsOwner?: boolean,
  ) =>
    call<{ saved: true }>(heard, imagesUrl(user), {
      method: 'POST',
      body: JSON.stringify({ roomIds, revision, permissions, canPostAsOwner }),
    }),
  harnessDirectory: (heard: HeardClient) =>
    call<import('../harness-identity').HarnessDirectory>(heard, '/api/agents/harness-identity'),
  social: (heard: HeardClient) => call<{ userIds: string[] }>(heard, '/api/agents/social'),
  list: (heard: HeardClient) => call<{ agents: AgentInfo[] }>(heard, '/api/agents'),
  create: (
    heard: HeardClient,
    input: { slug: string; displayName: string; runtimeLabel: string },
  ) =>
    call<{ agent: AgentInfo; accessToken: string }>(heard, '/api/agents', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  act: (
    heard: HeardClient,
    agentId: string,
    body:
      | { action: 'rotate' }
      | { action: 'revoke' }
      | { action: 'rename'; displayName: string; runtimeLabel?: string },
  ) =>
    call<{ agent: AgentInfo; accessToken?: string }>(
      heard,
      `/api/agents/${encodeURIComponent(agentId)}`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  setPermissions: (
    heard: HeardClient,
    agentId: string,
    body: {
      canPostAsOwner: boolean
      canPostInAnyHerd: boolean
      herdImageIds?: string[]
      ownerHerdIds: string[]
      canUpdateOwnerProfile: boolean
      accessToken?: string
      deviceId?: string | null
      dedicated?: boolean
    },
  ) =>
    call<{ agent: AgentInfo }>(heard, `/api/agents/${encodeURIComponent(agentId)}/permissions`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  setPostAsOwner: (
    heard: HeardClient,
    agentId: string,
    body:
      | { enabled: true; accessToken: string; deviceId?: string | null; dedicated?: boolean }
      | { enabled: false },
  ) =>
    call<{ agent: AgentInfo }>(heard, `/api/agents/${encodeURIComponent(agentId)}/post-as-owner`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
}

const lookupCache = new Map<string, AgentInfo | null>()

/** Batch lookup of agent accounts, cached per tab. Non-agents resolve to null. */
export async function lookupAgents(ids: string[]): Promise<Map<string, AgentInfo | null>> {
  const missing = ids.filter((id) => /^@agent\./.test(id) && !lookupCache.has(id))
  if (missing.length) {
    const res = await fetch(
      `/api/agents/lookup?ids=${encodeURIComponent(missing.join(','))}`,
    ).catch(() => null)
    const json = res && res.ok ? ((await res.json()) as { agents: AgentInfo[] }) : { agents: [] }
    for (const id of missing) lookupCache.set(id, json.agents.find((a) => a.userId === id) ?? null)
  }
  return new Map(ids.map((id) => [id, lookupCache.get(id) ?? null]))
}
