import type { HeardClient } from '@heard/core'

export interface Invite {
  code: string
  uses_left: number
  expires_at: string | null
  created_at: string
}

function headers(heard: HeardClient): HeadersInit {
  return { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` }
}

export async function listInvites(heard: HeardClient): Promise<Invite[]> {
  const res = await fetch('/api/invites', { headers: headers(heard) })
  if (!res.ok) throw new Error(`invites_${res.status}`)
  return ((await res.json()) as { invites: Invite[] }).invites
}

export async function createInvite(heard: HeardClient): Promise<Invite> {
  const res = await fetch('/api/invites', { method: 'POST', headers: headers(heard) })
  if (!res.ok) throw new Error(`invite_${res.status}`)
  return ((await res.json()) as { invite: Invite }).invite
}

export async function revokeInvite(heard: HeardClient, code: string): Promise<void> {
  const res = await fetch(`/api/invites?code=${encodeURIComponent(code)}`, {
    method: 'DELETE',
    headers: headers(heard),
  })
  if (!res.ok) throw new Error(`invite_${res.status}`)
}

/** The link a new person opens: the signup page with the code filled in. */
export function inviteLink(code: string): string {
  return `${window.location.origin}/signup?code=${encodeURIComponent(code)}`
}

export async function sendDirectInvite(
  heard: HeardClient | null,
  recipient: { email: string } | { phone: string },
  requestId: string,
): Promise<void> {
  const response = await fetch(heard ? '/api/invites' : '/api/operator/email-invite', {
    method: 'POST',
    headers: { ...(heard ? headers(heard) : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...recipient, requestId }),
  })
  const body = response.headers.get('content-type')?.includes('application/json')
    ? await response.json().catch(() => null)
    : null
  if (!response.ok || body?.sent !== true) throw new Error(body?.error ?? 'invite_unconfirmed')
}
