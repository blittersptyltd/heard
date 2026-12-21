import 'server-only'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import type { AgentEvent } from './agent-events'
import { postAgentWebhook } from './agent-events-deps'
import { decryptSecret } from './secrets'
import { createAdminClient } from './supabase-admin'

// Only accept dedicated Grok routine destinations. The shared HTTPS poster
// also pins a public DNS answer, rejects redirects and never logs response data.
export const wakeConfig = z
  .object({
    webhookUrl: z
      .string()
      .max(2048)
      .url()
      .refine((input) => {
        if (!URL.canParse(input)) return false
        // Grok Bot also issues routine URLs on the shared Cursor API host.
        // Only forward a bearer key to its canonical single-routine endpoint.
        if (/^https:\/\/api2\.cursor\.sh\/automations\/webhook\/[A-Za-z0-9_-]+$/.test(input))
          return true
        const url = new URL(input)
        return (
          url.protocol === 'https:' &&
          !url.username &&
          !url.password &&
          !url.port &&
          !url.search &&
          !url.hash &&
          url.pathname !== '/' &&
          /(^|\.)(grok\.com|x\.ai)$/.test(url.hostname)
        )
      }),
    senderKey: z
      .string()
      .min(16)
      .max(4096)
      .regex(/^[!-~]+$/),
  })
  .strict()

type Claim = { recipient: string; ticket: string; config: string; attempt: number }

export async function sendResume(claim: Claim) {
  try {
    const value = wakeConfig.parse(JSON.parse(decryptSecret(claim.config)))
    return await postAgentWebhook(
      value.webhookUrl,
      JSON.stringify({ type: 'heard.resume', wakeId: claim.ticket }),
      { Authorization: 'Bearer ' + value.senderKey },
    )
  } catch {
    return 'error'
  }
}

// No event queue mutation. Claims have their own cursor, retry clock and
// confirmation. An HTTP response must never overwrite a faster sync report.
export async function dispatchWakes(userId: string | null) {
  const db = createAdminClient()
  const { data, error } = await db.rpc('claim_grokbot_wakes', { p_user: userId })
  if (error) throw new Error('wake_claim_failed')
  for (const claim of (data ?? []) as Claim[]) {
    const accepted = (await sendResume(claim)) === 'ok'
    const { error: updateError } = await db
      .from('grokbot_wake_pilots')
      .update(
        accepted
          ? { state: 'accepted', accepted_at: new Date().toISOString() }
          : { state: 'failed' },
      )
      .eq('user_id', claim.recipient)
      .eq('wake_id', claim.ticket)
      .eq('attempts', claim.attempt)
      .eq('state', 'sending')
    if (updateError) throw new Error('wake_result_failed')
    if (!accepted) console.warn('GrokBot resume request failed', { attempt: claim.attempt })
    if (claim.attempt === 2) console.warn('GrokBot sync confirmation overdue')
  }
}

// Never hold up a Matrix push response. The minute cron also picks up a missed
// after() callback and handles timed-out claims even if no more pushes arrive.
export function scheduleWake(
  event: AgentEvent,
  afterResponse: (callback: () => Promise<void>) => void,
) {
  if (
    !event.encrypted ||
    !event.eventId ||
    !event.roomId ||
    !['activity', 'reply', 'thread'].includes(event.reason)
  )
    return
  try {
    afterResponse(async () => {
      try {
        const { data, error } = await createAdminClient()
          .from('grokbot_wake_pilots')
          .select('user_id')
          .eq('user_id', event.userId)
          .eq('room_id', event.roomId)
          .eq('enabled', true)
          .lt('activated_at', event.createdAt)
          .maybeSingle()
        if (error) throw new Error('wake_lookup_failed')
        if (!data) return
        await sleep(7000)
        await dispatchWakes(event.userId)
      } catch {
        console.error('GrokBot wake deferred to scheduled retry')
      }
    })
  } catch {
    console.error('GrokBot wake scheduling unavailable')
  }
}
