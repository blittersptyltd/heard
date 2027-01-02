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

export type InviteReceipt = { unlisted: boolean }

// Pass confirmation across client navigation once. The URL alone cannot claim success.
export const incomingInvitation = new WeakMap<HeardClient, InviteReceipt>()
export function invitationsPage(heard: HeardClient | null, receipt: InviteReceipt) {
  if (heard) incomingInvitation.set(heard, receipt)
  return '/connections#invitations'
}

export type PendingInvitation = { sent_label: string; sent_at: string; expires_at: string }

export async function pendingInvitations(
  heard: HeardClient,
  signal: AbortSignal,
): Promise<PendingInvitation[]> {
  const response = await fetch('/api/invites?pending=1', {
    headers: headers(heard),
    cache: 'no-store',
    signal,
  })
  if (!response.ok) throw new Error('Could not load invitations')
  const { pending } = await response.json()
  if (!Array.isArray(pending)) throw new Error('Invalid invitations response')
  return pending
}

export async function sendDirectInvite(
  heard: HeardClient | null,
  recipient: { email: string } | { phone: string },
  requestId: string,
) {
  const response = await fetch(heard ? '/api/invites' : '/api/operator/email-invite', {
    method: 'POST',
    headers: { ...(heard ? headers(heard) : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...recipient, requestId }),
  })
  const body = response.headers.get('content-type')?.includes('application/json')
    ? await response.json().catch(() => null)
    : null
  if (!response.ok || body?.sent !== true) throw new Error(body?.error ?? 'invite_unconfirmed')
  return { unlisted: body.unlisted === true }
}
