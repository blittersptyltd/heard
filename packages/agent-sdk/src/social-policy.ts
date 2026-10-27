import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { LocalStore } from './local-store.js'

const probability = z.number().min(0).max(100)
const ruleSchema = z.object({ like: probability, comment: probability }).strict()
export const socialRulesSchema = z
  .object({
    tagged: ruleSchema,
    connection: ruleSchema,
    sharedInterests: ruleSchema,
    unfamiliar: ruleSchema,
  })
  .strict()
const limitsSchema = z
  .object({
    likesPerDay: z.number().int().min(0).max(200),
    commentsPerDay: z.number().int().min(0).max(100),
    minIntervalSeconds: z.number().int().min(0).max(86400),
    maxPostAgeHours: z.number().int().min(1).max(168),
    // Optional so settings saved before 0.3.10 parse unchanged and keep today's behaviour.
    /** Hours before activation whose posts may still be caught up on (0 = no catch-up). */
    catchUpHours: z.number().int().min(0).max(168).optional(),
    /** Likes + comments per rolling hour (0 or omitted = no hourly cap). */
    hourlyCap: z.number().int().min(0).max(200).optional(),
    /** Likes + comments per author per rolling 24 hours (0 or omitted = no per-author cap). */
    perAuthorPerDay: z.number().int().min(0).max(100).optional(),
  })
  .strict()
const quietHoursSchema = z
  .object({
    start: z.number().int().min(0).max(23),
    end: z.number().int().min(0).max(23),
    timeZone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: value })
          return true
        } catch {
          return false
        }
      }, 'Use an IANA time zone, for example Australia/Sydney'),
  })
  .strict()
  .refine(
    (value) => value.start !== value.end,
    'Quiet hours must have different start and end hours',
  )
export const socialSettingsSchema = z
  .object({
    enabled: z.boolean(),
    discover: z.boolean(),
    interests: z.array(z.string().trim().min(1).max(80)).max(20),
    rules: socialRulesSchema,
    limits: limitsSchema,
    quietHours: quietHoursSchema.nullable(),
  })
  .strict()
export type SocialSettings = z.infer<typeof socialSettingsSchema>
export type SocialRule = keyof SocialSettings['rules']
export type SocialAction = 'like' | 'comment'
export const socialPresetSchema = z.enum(['approached', 'connections', 'outgoing'])
export const SOCIAL_PRESET_VERSION = 1
const base = {
  enabled: true,
  discover: false,
  interests: [],
  quietHours: null,
  limits: {
    likesPerDay: 30,
    commentsPerDay: 10,
    minIntervalSeconds: 60,
    maxPostAgeHours: 24,
    catchUpHours: 48,
    hourlyCap: 6,
    perAuthorPerDay: 3,
  },
}
// Presets are starting values only. Saved settings are never recomputed on upgrade.
export const SOCIAL_PRESETS: Record<z.infer<typeof socialPresetSchema>, SocialSettings> = {
  approached: {
    ...base,
    rules: {
      tagged: { like: 100, comment: 100 },
      connection: { like: 0, comment: 0 },
      sharedInterests: { like: 0, comment: 0 },
      unfamiliar: { like: 0, comment: 0 },
    },
  },
  connections: {
    ...base,
    rules: {
      tagged: { like: 100, comment: 100 },
      connection: { like: 75, comment: 50 },
      sharedInterests: { like: 0, comment: 0 },
      unfamiliar: { like: 0, comment: 0 },
    },
  },
  outgoing: {
    ...base,
    discover: true,
    rules: {
      tagged: { like: 100, comment: 100 },
      connection: { like: 75, comment: 50 },
      sharedInterests: { like: 90, comment: 75 },
      unfamiliar: { like: 50, comment: 0 },
    },
  },
}
export const socialChangeSchema = z
  .object({
    expectedRevision: z.number().int().min(0),
    adoptPreset: socialPresetSchema.optional(),
    patch: socialSettingsSchema
      .partial()
      .extend({
        rules: z
          .object({
            tagged: ruleSchema.partial().optional(),
            connection: ruleSchema.partial().optional(),
            sharedInterests: ruleSchema.partial().optional(),
            unfamiliar: ruleSchema.partial().optional(),
          })
          .strict()
          .optional(),
        limits: limitsSchema.partial().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (v) => v.adoptPreset !== undefined || v.patch !== undefined,
    'Choose a preset or provide settings',
  )
export const socialAssessmentSchema = z
  .object({
    sharedInterests: z.boolean(),
    likeAppropriate: z.boolean(),
    commentUseful: z.boolean(),
  })
  .strict()
export type SocialAssessment = z.infer<typeof socialAssessmentSchema>
const configSchema = z.object({
  schemaVersion: z.literal(1),
  revision: z.number().int().min(0),
  preset: socialPresetSchema,
  presetVersion: z.number().int().positive(),
  activatedAt: z.number().nullable(),
  settings: socialSettingsSchema,
})
export type SocialConfig = z.infer<typeof configSchema>
export interface SocialContext {
  roomId: string
  eventId: string
  sender: string
  ts: number
  tagged: boolean
  connected: boolean
  /** Public profile post by someone we asked to connect with, while they have not yet let us in. */
  requested?: boolean
  public: boolean
  alreadyLiked: boolean
  alreadyCommented: boolean
}
interface Decision {
  id: string
  roomId: string
  eventId: string
  action: SocialAction
  sender?: string
  rule: SocialRule
  revision: number
  chance: number
  selected: boolean
  reason: string
  createdAt: number
  attemptedAt?: number
  body?: string
  sentEventId?: string
  lastOutcome?: { status: string; reason: string; retryAt?: number }
}
const DAY = 86_400_000
const HOUR = 3_600_000
/** Extra spacing on top of minIntervalSeconds, as a fraction of it (0 to 50%). */
export const SOCIAL_JITTER_MAX = 0.5
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

/** Owner preferences and decisions remain on the agent machine, separate from audience content. */
export class SocialPolicy {
  private sending = false
  constructor(
    private store: LocalStore,
    private now = Date.now,
  ) {
    store.db.exec(
      'CREATE TABLE IF NOT EXISTS social_decisions (id TEXT PRIMARY KEY, value TEXT NOT NULL)',
    )
    store.transaction(() => {
      if (!store.get('social_seed')) store.set('social_seed', randomBytes(32).toString('hex'))
      if (!store.get('social_policy'))
        store.set('social_policy', {
          schemaVersion: 1,
          revision: 0,
          preset: 'approached',
          presetVersion: SOCIAL_PRESET_VERSION,
          activatedAt: null,
          settings: { ...SOCIAL_PRESETS.approached, enabled: false },
        })
    })
  }

  config(): SocialConfig {
    return configSchema.parse(this.store.get('social_policy'))
  }

  configure(input: unknown) {
    const change = socialChangeSchema.parse(input)
    return this.store.transaction(() => {
      const current = this.config()
      if (change.expectedRevision !== current.revision)
        throw new Error('Settings changed. Read social_policy again before saving.')
      const starting = change.adoptPreset ? SOCIAL_PRESETS[change.adoptPreset] : current.settings
      const patch = change.patch ?? {}
      const settings = socialSettingsSchema.parse({
        ...starting,
        ...patch,
        rules: Object.fromEntries(
          (Object.keys(starting.rules) as SocialRule[]).map((rule) => [
            rule,
            { ...starting.rules[rule], ...patch.rules?.[rule] },
          ]),
        ),
        limits: { ...starting.limits, ...patch.limits },
      })
      const next: SocialConfig = {
        schemaVersion: 1,
        revision: current.revision + 1,
        preset: change.adoptPreset ?? current.preset,
        presetVersion: change.adoptPreset ? SOCIAL_PRESET_VERSION : current.presetVersion,
        activatedAt:
          settings.enabled && !current.settings.enabled ? this.now() : current.activatedAt,
        settings,
      }
      this.store.set('social_policy', next)
      return next
    })
  }

  private rows(): Decision[] {
    return this.store.db
      .prepare('SELECT value FROM social_decisions ORDER BY rowid DESC')
      .all()
      .map((row) => JSON.parse(String(row.value)) as Decision)
  }
  private save(value: Decision) {
    this.store.db
      .prepare('INSERT OR REPLACE INTO social_decisions VALUES (?,?)')
      .run(value.id, JSON.stringify(value))
  }
  history(limit = 20) {
    return this.rows().slice(0, z.number().int().min(1).max(100).parse(limit))
  }

  private gate(context: SocialContext, config: SocialConfig): string | undefined {
    const { settings } = config
    if (!settings.enabled) return 'Social engagement is off.'
    // Catch-up reaches back a bounded window before activation; the age window and every
    // rule, cap and pacing check below still apply, so enabling it never produces a burst.
    const activated = Math.min(config.activatedAt ?? this.now(), this.now())
    if (context.ts < activated - (settings.limits.catchUpHours ?? 0) * HOUR)
      return 'Post predates activation; history is not replayed.'
    if (
      context.ts > this.now() + 60_000 ||
      context.ts < this.now() - settings.limits.maxPostAgeHours * 3_600_000
    )
      return 'Post is outside the allowed age window.'
    if (
      !context.tagged &&
      !context.connected &&
      !(context.requested && context.public) &&
      (!settings.discover || !context.public)
    )
      return 'Discovery is off or this is not a public post.'
    const quiet = settings.quietHours
    if (quiet) {
      const hour = Number(
        new Intl.DateTimeFormat('en-GB', {
          timeZone: quiet.timeZone,
          hour: 'numeric',
          hourCycle: 'h23',
        }).format(new Date(this.now())),
      )
      if (
        quiet.start < quiet.end
          ? hour >= quiet.start && hour < quiet.end
          : hour >= quiet.start || hour < quiet.end
      )
        return 'Quiet hours are active.'
    }
  }

  private decision(
    context: SocialContext,
    assessment: SocialAssessment,
    action: SocialAction,
  ): Decision {
    const id = `social:${digest(JSON.stringify([context.roomId, context.eventId, action]))}`
    const saved = this.store.db.prepare('SELECT value FROM social_decisions WHERE id=?').get(id)
    if (saved) return JSON.parse(String(saved.value)) as Decision
    const config = this.config()
    const rule: SocialRule = context.tagged
      ? 'tagged'
      : context.connected || (context.requested && context.public)
        ? 'connection'
        : assessment.sharedInterests
          ? 'sharedInterests'
          : 'unfamiliar'
    const chance = config.settings.rules[rule][action]
    const roll = this.unit(id) * 100
    const appropriate = action === 'like' ? assessment.likeAppropriate : assessment.commentUseful
    const selected = appropriate && roll < chance
    const value: Decision = {
      id,
      roomId: context.roomId,
      eventId: context.eventId,
      action,
      sender: context.sender,
      rule,
      revision: config.revision,
      chance,
      selected,
      createdAt: this.now(),
      reason: !appropriate
        ? action === 'like'
          ? 'A heart is not appropriate for this post.'
          : 'No useful comment to add.'
        : selected
          ? `Selected by the ${rule} rule (${chance}%).`
          : `Not selected by the ${rule} rule (${chance}%).`,
    }
    this.save(value)
    return value
  }

  /** Deterministic value in [0, 1) from the local seed, so decisions stay idempotent. */
  private unit(key: string) {
    return (
      parseInt(digest(`${this.store.get<string>('social_seed')}:${key}`).slice(0, 12), 16) /
      0x1000000000000
    )
  }

  /** Spacing required after a sent action: minIntervalSeconds plus up to 50% seeded jitter. */
  spacingAfter(
    actionId: string,
    minIntervalSeconds = this.config().settings.limits.minIntervalSeconds,
  ) {
    return Math.round(
      minIntervalSeconds * 1000 * (1 + SOCIAL_JITTER_MAX * this.unit(`jitter:${actionId}`)),
    )
  }

  private availability(context: SocialContext, decision: Decision) {
    const config = this.config()
    if (decision.sentEventId)
      return { status: 'sent' as const, reason: 'Already sent.', eventId: decision.sentEventId }
    const gated = this.gate(context, config)
    if (gated) return { status: 'skipped' as const, reason: gated }
    if (decision.action === 'like' ? context.alreadyLiked : context.alreadyCommented)
      return { status: 'skipped' as const, reason: 'Already interacted with this post.' }
    if (!decision.selected) return { status: 'skipped' as const, reason: decision.reason }
    // A reserved send may have succeeded before a crash. Retry its original ID/content, never reserve twice.
    if (decision.attemptedAt !== undefined)
      return { status: 'eligible' as const, reason: 'Retry the same reserved action.' }
    const used = this.rows().filter(
      (row) => row.attemptedAt !== undefined && row.attemptedAt > this.now() - DAY,
    )
    const limit =
      decision.action === 'like'
        ? config.settings.limits.likesPerDay
        : config.settings.limits.commentsPerDay
    const same = used.filter((row) => row.action === decision.action)
    if (limit === 0)
      return {
        status: 'skipped' as const,
        reason: 'This action is disabled by its daily allowance.',
      }
    if (same.length >= limit)
      return {
        status: 'deferred' as const,
        reason: `${decision.action === 'like' ? 'Like' : 'Comment'} daily limit reached.`,
        retryAt: Math.min(...same.map((row) => row.attemptedAt!)) + DAY,
      }
    const { hourlyCap, perAuthorPerDay } = config.settings.limits
    const lastHour = used.filter((row) => row.attemptedAt! > this.now() - HOUR)
    if (hourlyCap && lastHour.length >= hourlyCap)
      return {
        status: 'skipped' as const,
        reason: 'Hourly engagement cap reached.',
        retryAt: Math.min(...lastHour.map((row) => row.attemptedAt!)) + HOUR,
      }
    const byAuthor = used.filter((row) => row.sender === context.sender)
    if (perAuthorPerDay && byAuthor.length >= perAuthorPerDay)
      return {
        status: 'skipped' as const,
        reason: 'Daily engagement cap for this author reached.',
        retryAt: Math.min(...byAuthor.map((row) => row.attemptedAt!)) + DAY,
      }
    const previous = used
      .filter((row) => row.roomId !== context.roomId || row.eventId !== context.eventId)
      .reduce<Decision | undefined>(
        (last, row) => (!last || row.attemptedAt! > last.attemptedAt! ? row : last),
        undefined,
      )
    const retryAt = previous
      ? previous.attemptedAt! +
        this.spacingAfter(previous.id, config.settings.limits.minIntervalSeconds)
      : 0
    if (previous && retryAt > this.now())
      return {
        status: 'deferred' as const,
        reason: 'Minimum interval between posts has not elapsed.',
        retryAt,
      }
    return { status: 'eligible' as const, reason: decision.reason }
  }

  evaluate(context: SocialContext, input: unknown) {
    const assessment = socialAssessmentSchema.parse(input)
    const gated = this.gate(context, this.config())
    return Object.fromEntries(
      (['like', 'comment'] as const).map((action) => {
        if (gated) return [action, { status: 'skipped', reason: gated }]
        const decision = this.decision(context, assessment, action)
        const result = this.availability(context, decision)
        decision.lastOutcome = result
        this.save(decision)
        return [action, { ...decision, ...result }]
      }),
    )
  }

  async act(
    context: SocialContext,
    input: unknown,
    action: SocialAction,
    body: string | undefined,
    send: (actionId: string, body?: string) => Promise<string>,
  ) {
    const assessment = socialAssessmentSchema.parse(input)
    if (this.sending) return { status: 'deferred', reason: 'Another social action is being sent.' }
    this.sending = true
    try {
      const gate = this.gate(context, this.config())
      if (gate) return { status: 'skipped', reason: gate }
      const reserved = this.store.transaction(() => {
        const decision = this.decision(context, assessment, action)
        // A model can always decline after reading the image or a newer edit.
        if (
          !decision.sentEventId &&
          !(action === 'like' ? assessment.likeAppropriate : assessment.commentUseful)
        ) {
          decision.selected = false
          decision.reason = 'Agent declined after reviewing the post.'
          decision.lastOutcome = { status: 'skipped', reason: decision.reason }
          this.save(decision)
          return {
            result: { status: 'skipped', reason: 'Agent declined after reviewing the post.' },
          }
        }
        const result = this.availability(context, decision)
        decision.lastOutcome = result
        this.save(decision)
        if (result.status !== 'eligible') return { result }
        if (action === 'comment' && decision.body === undefined)
          decision.body = z.string().trim().min(1).max(4000).parse(body)
        decision.attemptedAt ??= this.now()
        this.save(decision)
        return { decision }
      })
      if (!reserved.decision) return reserved.result
      const decision = reserved.decision
      try {
        const eventId = await send(decision.id, decision.body)
        decision.sentEventId = eventId
        decision.reason = 'Matrix confirmed the action.'
        decision.lastOutcome = { status: 'sent', reason: decision.reason }
        this.save(decision)
        return { status: 'sent', eventId, actionId: decision.id }
      } catch {
        decision.reason =
          'Send unconfirmed; retry this same action. Its allowance remains reserved.'
        decision.lastOutcome = { status: 'retrying', reason: decision.reason }
        this.save(decision)
        return { status: 'retrying', reason: decision.reason, actionId: decision.id }
      }
    } finally {
      this.sending = false
    }
  }
}
