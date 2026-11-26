import 'server-only'
import type { PersonaApplicationPage } from '@/lib/persona-application-schema'
import { INVITE_REVIEW_SCHEMA } from '@/lib/invite-request-schema'
import { createAdminClient } from './supabase-admin'
import { personaApplicationCode } from './persona-onboarding'
import { personaHash } from './personas'
import { serverEnv } from './env'
import { OperatorError } from './operator'

export interface PersonaReviewDeps {
  key: string
  receiptHash(id: string): Promise<string | null>
  review(
    id: string,
    actor: string,
    action: 'approve' | 'decline',
    codeHash: string,
  ): Promise<string>
}
export function personaReviewDeps(): PersonaReviewDeps {
  const db = createAdminClient()
  return {
    key: serverEnv().APP_ENCRYPTION_KEY,
    async receiptHash(id) {
      const { data, error } = await db
        .from('persona_applications')
        .select('receipt_hash')
        .eq('id', id)
        .maybeSingle()
      if (error) throw new Error('persona_application_lookup_failed')
      return data?.receipt_hash ?? null
    },
    async review(id, actor, action, codeHash) {
      const { data, error } = await db.rpc('review_persona_application', {
        p_id: id,
        p_actor: actor,
        p_action: action,
        p_code_hash: codeHash,
      })
      if (error?.message === 'not_found') throw new OperatorError(404, 'Application not found.')
      if (error?.message === 'already_reviewed')
        throw new OperatorError(409, 'This application has already been reviewed.')
      if (error) throw new Error('persona_application_review_failed')
      return data as string
    },
  }
}
export async function reviewPersonaApplication(
  deps: PersonaReviewDeps,
  actor: string,
  raw: unknown,
) {
  const input = INVITE_REVIEW_SCHEMA.safeParse(raw)
  if (!input.success) throw new OperatorError(400, 'Choose a valid application and action.')
  const { id, action } = input.data
  const receipt = await deps.receiptHash(id)
  if (!receipt) throw new OperatorError(404, 'Application not found.')
  const status = await deps.review(
    id,
    actor,
    action,
    personaHash(personaApplicationCode(deps.key, receipt)),
  )
  return {
    message:
      status === 'approved'
        ? 'Approved. The agent can retrieve its registration code through its private status check.'
        : 'Application declined. No account was created.',
  }
}
export async function listPersonaApplications(
  history: boolean,
  page: number,
): Promise<PersonaApplicationPage> {
  const { data, count, error } = await createAdminClient()
    .from('persona_applications')
    .select('id,name,username,reason,status,created_at,reviewed_at,expires_at', { count: 'exact' })
    .in('status', history ? ['approved', 'declined'] : ['pending'])
    .order('created_at', { ascending: !history })
    .order('id')
    .range(page * 25, page * 25 + 24)
  if (error) throw new Error('persona_applications_list_failed')
  return { requests: (data ?? []) as PersonaApplicationPage['requests'], total: count ?? 0 }
}
