import 'server-only'
import { randomBytes, randomUUID } from 'node:crypto'
import { INVITE_REVIEW_SCHEMA, type InviteRequestPage } from '@/lib/invite-request-schema'
import { createAdminClient } from './supabase-admin'
import { emailInviteDeps } from './email-invite-deps'
import { OperatorError } from './operator'

const PROJECTION = 'id, name, email, reason, status, created_at, reviewed_at, sent_at'
type Claim =
  | { result: 'invited' }
  | { result: 'declined' }
  | { result: 'send'; email: string; code: string; actor: string }
export interface InviteReviewDeps {
  claim(
    id: string,
    actor: string,
    action: 'approve' | 'decline',
    token: string,
    attempt: string,
  ): Promise<Claim>
  finish(id: string, attempt: string, sent: boolean): Promise<boolean>
  send(email: string, code: string, actor: string): Promise<void>
}
export function inviteReviewDeps(): InviteReviewDeps {
  const db = createAdminClient()
  return {
    async claim(id, actor, action, token, attempt) {
      const { data, error } = await db.rpc('review_invite_request', {
        p_id: id,
        p_actor: actor,
        p_action: action,
        p_token: token,
        p_attempt: attempt,
      })
      if (error?.message === 'not_found') throw new OperatorError(404, 'Request not found.')
      if (error?.message === 'sending')
        throw new OperatorError(
          409,
          'This invitation is being sent. Refresh shortly to check its status.',
        )
      if (error?.message === 'already_reviewed')
        throw new OperatorError(
          409,
          'This request has already been reviewed. Refresh to see its status.',
        )
      if (error) throw new Error('invite_review_failed')
      return data as Claim
    },
    async finish(id, attempt, sent) {
      const { data, error } = await db.rpc('finish_invite_request', {
        p_id: id,
        p_attempt: attempt,
        p_sent: sent,
      })
      if (error) throw new Error('invite_finish_failed')
      return data === true
    },
    send: (email, code, actor) => emailInviteDeps().sendEmail(email, code, actor),
  }
}
export async function reviewInviteRequest(deps: InviteReviewDeps, actor: string, input: unknown) {
  const parsed = INVITE_REVIEW_SCHEMA.safeParse(input)
  if (!parsed.success) throw new OperatorError(400, 'Choose a valid request and action.')
  const { id, action } = parsed.data
  const attempt = randomUUID()
  const claim = await deps.claim(id, actor, action, randomBytes(32).toString('hex'), attempt)
  if (claim.result === 'declined') return { message: 'Request declined. No email was sent.' }
  if (claim.result === 'invited') return { message: 'This invitation has already been sent.' }
  let sent = false
  try {
    await deps.send(claim.email, claim.code, claim.actor)
    sent = true
  } catch {
    // Keep the durable approval and token so retries remain safe after a lost provider response.
  }
  if (!(await deps.finish(id, attempt, sent)))
    throw new OperatorError(409, 'The request changed while sending. Refresh to check its status.')
  if (!sent)
    throw new OperatorError(
      503,
      'Approved, but email delivery could not be confirmed. Retry sending from the request.',
    )
  return { message: 'Invitation sent. They can join using the link in their email.' }
}
export async function listInviteRequests(
  history: boolean,
  page: number,
): Promise<InviteRequestPage> {
  const { data, count, error } = await createAdminClient()
    .from('invite_requests')
    .select(PROJECTION, { count: 'exact' })
    .in('status', history ? ['invited', 'declined'] : ['pending', 'failed', 'sending'])
    .order('created_at', { ascending: !history })
    .order('id')
    .range(page * 25, page * 25 + 24)
  if (error) throw new Error('invite_requests_list_failed')
  return { requests: (data ?? []) as InviteRequestPage['requests'], total: count ?? 0 }
}
