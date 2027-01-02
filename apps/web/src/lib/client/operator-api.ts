import type { DeliveryProvider } from '../delivery-providers'
import type { HeardClient } from '@heard/core'

export interface OperatorOverview {
  server: {
    discovery?: { discoverable: boolean; peers: string[] }
    country?: string
    domain: string | null
    homeserverUrl: string
    publicFederation: boolean
    build: string | null
    infrastructure?: { service: string; provider: string; location: string }[]
  }
  authentication?: {
    status: 'configured' | 'incomplete' | 'unconfigured'
    clientId?: string | null
  }
  me: string
  providers: {
    provider: DeliveryProvider
    account_label?: string | null
    sender: string
    enabled: boolean
    updated_at: string
  }[]
  invites: {
    code: string
    created_by: string | null
    uses_left: number
    expires_at: string | null
    created_at: string
  }[]
  reports: {
    event_id?: string
    room_id?: string
    category?: string
    serverLabel?: string
    outcome?: string
    appeal_of?: number
    id: number
    reporter_user_id: string
    reported_user_id: string
    reason: string
    created_at: string
    resolved_at: string | null
    resolution: string | null
  }[]
  audit: { id: number; actor: string; action: string; target: string; created_at: string }[]
  deliveries: {
    id: string
    actor: string
    provider: string
    status: string
    result: string | null
    created_at: string
  }[]
}
export function operatorHeaders(heard: HeardClient | null): Record<string, string> {
  return heard ? { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` } : {}
}
export async function operatorRequest<T>(
  heard: HeardClient | null,
  body?: unknown,
  accessOnly = false,
  userId?: string,
  smsSenders = false,
): Promise<T> {
  try {
    const response = await fetch(
      `/api/operator${smsSenders ? '?smsSenders=1' : userId ? `?userId=${encodeURIComponent(userId)}` : accessOnly ? '?access=1' : ''}`,
      {
        method: body ? 'POST' : 'GET',
        cache: 'no-store',
        headers: {
          ...operatorHeaders(heard),
          'Content-Type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    )
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw new Error('Could not reach heard admin.')
    const data = await response.json()
    if (!response.ok)
      throw new Error(typeof data.error === 'string' ? data.error : 'Request failed.')
    return data as T
  } catch (error) {
    throw error instanceof Error ? error : new Error('Could not reach heard admin.')
  }
}

/** Whether each account is a heard operator, asked once per page load. Errors mean no. */
const operators = new Map<string, Promise<boolean>>()
export function isOperator(heard: HeardClient): Promise<boolean> {
  let known = operators.get(heard.userId)
  if (!known) {
    known = operatorRequest<{ operator: boolean }>(heard, undefined, true)
      .then((result) => result.operator === true)
      .catch(() => false)
    operators.set(heard.userId, known)
  }
  return known
}
