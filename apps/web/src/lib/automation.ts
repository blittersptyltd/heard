import { z } from 'zod'

export const serviceId = z
  .string()
  .trim()
  .max(255)
  .regex(/^@[^\s:]+:[^\s/]+$/)
export const policyInput = z.strictObject({
  generated: z.enum(['label', 'block']),
  features: z.boolean(),
  automation: z.enum(['approved', 'off', 'all']),
  declaration: z.boolean(),
  approved: z
    .array(serviceId)
    .max(80)
    .transform((ids) => [...new Set(ids)]),
  revision: z.number().int().nonnegative(),
  paused: z.boolean(),
})
export type Policy = z.infer<typeof policyInput>
export function initialPolicy(domain: string): Policy {
  const strict = domain.toLowerCase() === 'blitters.heardme.app'
  return {
    generated: strict ? 'block' : 'label',
    features: !strict,
    automation: strict ? 'off' : 'approved',
    declaration: strict,
    approved: [],
    revision: 0,
    paused: strict,
  }
}
export function transition(before: Policy, next: Policy, restart: boolean): Policy {
  const off = next.automation === 'off'
  return { ...next, revision: before.revision + 1, paused: off || (before.paused && !restart) }
}
export type Origin = {
  aiText?: boolean
  aiMedia?: number[]
  assistant?: boolean
  automated?: boolean
  declared?: boolean
}
export const reportReason = 'Undisclosed AI or automation'
export const hasAI = (o: Origin) => !!(o.aiText || o.aiMedia?.length)
export const isService = (id: string) => /^@(ai|agent)\./.test(id)
export type Publication = {
  actor: string
  service?: boolean
  builtIn?: boolean
  scheduled?: boolean
  post?: boolean
  origin?: Origin
}
export function refusal(policy: Policy, p: Publication, suspended = false): string | undefined {
  const bot =
    p.service || isService(p.actor) || p.origin?.automated || p.scheduled || p.origin?.assistant
  if (suspended) return 'Service suspended. Check the moderation decision.'
  if ((p.builtIn || p.actor.startsWith('@ai.')) && !policy.features)
    return 'Built-in AI is off on this server.'
  if (bot) {
    if (policy.automation === 'off') return 'Automated posts and replies are off on this server.'
    if (policy.paused) return 'Automated jobs are paused. The owner must restart them.'
    if (policy.automation !== 'all' && !policy.approved.includes(p.actor))
      return 'This service has not been approved by the server owner.'
  }
  if (policy.generated === 'block' && (hasAI(p.origin ?? {}) || p.actor.startsWith('@ai.')))
    return 'This server does not accept AI-generated work.'
  if (p.post && policy.declaration && !p.origin?.declared)
    return 'Declare whether this post contains AI-generated work.'
}
export const outcomes = [
  'dismiss',
  'aiText',
  'aiMedia',
  'automated',
  'restrict',
  'suspend',
  'reinstate',
  'restore',
] as const
export type Outcome = (typeof outcomes)[number]
export type Ruling = {
  event_id: string
  reported_user_id: string
  outcome: Outcome
  resolution: string
  media: number | null
}
export function display(policy: Pick<Policy, 'generated'>, origin: Origin, ruling?: Ruling) {
  const known = { ...origin }
  if (ruling?.outcome === 'aiText') known.aiText = true
  if (ruling?.outcome === 'aiMedia')
    known.aiMedia = [...new Set([...(known.aiMedia ?? []), ruling.media ?? 0])]
  if (ruling?.outcome === 'automated') known.automated = true
  return {
    origin: known,
    visible: ruling?.outcome !== 'restrict' && !(policy.generated === 'block' && hasAI(known)),
  }
}
export function labels(o: Origin) {
  return [
    o.assistant ? 'Published with a Heard assistant' : o.automated ? 'Automated' : null,
    o.aiText ? 'AI-generated text' : null,
    ...(o.aiMedia ?? []).map((n) => 'AI-generated media ' + (n + 1)),
  ].filter(Boolean)
}
