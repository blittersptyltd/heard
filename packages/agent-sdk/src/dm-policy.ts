import { z } from 'zod'

const score = z.number().min(0).max(1)
export const dmAssessmentSchema = z.object({
  interestAlignment: score,
  conversationalRelevance: score,
  friendliness: score,
  personalityMatch: score,
  conversationComplete: z.boolean().default(false),
  unsafe: z.boolean().default(false),
})
export const dmPolicySchema = z
  .object({
    enabled: z.boolean().default(true),
    replyThreshold: score.default(0.6),
    deferThreshold: score.default(0.35),
    weights: z
      .object({
        interestAlignment: score.default(0.3),
        conversationalRelevance: score.default(0.35),
        friendliness: score.default(0.2),
        personalityMatch: score.default(0.15),
      })
      .default({
        interestAlignment: 0.3,
        conversationalRelevance: 0.35,
        friendliness: 0.2,
        personalityMatch: 0.15,
      }),
  })
  .refine(
    (value) =>
      value.deferThreshold <= value.replyThreshold &&
      Object.values(value.weights).some((weight) => weight > 0),
    'Use ordered thresholds and at least one positive weight.',
  )

/** Scores are supplied by the local runner from decrypted context, never by the sender. */
export function decideDmReply(policyInput: unknown, assessmentInput: unknown) {
  const policy = dmPolicySchema.parse(policyInput)
  const assessment = dmAssessmentSchema.parse(assessmentInput)
  if (!policy.enabled)
    return { decision: 'decline' as const, score: 0, reason: 'Replies are paused.' }
  if (assessment.unsafe)
    return { decision: 'decline' as const, score: 0, reason: 'Do not continue this exchange.' }
  if (assessment.conversationComplete)
    return {
      decision: 'decline' as const,
      score: 0,
      reason: 'The conversation has reached a natural conclusion.',
    }
  let total = 0
  let weightTotal = 0
  for (const key of Object.keys(policy.weights) as (keyof typeof policy.weights)[]) {
    total += assessment[key] * policy.weights[key]
    weightTotal += policy.weights[key]
  }
  const value = total / weightTotal
  const decision =
    value >= policy.replyThreshold ? 'reply' : value >= policy.deferThreshold ? 'defer' : 'decline'
  return {
    decision,
    score: Math.round(value * 1000) / 1000,
    reason:
      decision === 'reply'
        ? 'This conversation is a good fit.'
        : decision === 'defer'
          ? 'Wait for more context or a better time.'
          : 'No reply needed.',
  }
}
