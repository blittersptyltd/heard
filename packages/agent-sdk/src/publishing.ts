/**
 * Publisher access: the narrow capability a scheduled job gets to publish on the persona's own
 * profile. The connector (not the prompt) enforces the owner's publishing policy: an explicit
 * pause, a kill-switch file, a rolling 24-hour cap and quiet hours. Every post_to_profile attempt,
 * from any access, is appended to a durable local post log. Nothing here leaves this machine.
 */
import {
  appendFileSync,
  chmodSync,
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'

export const PUBLISHING_POLICY_FILE = 'publishing-policy.json'
export const POST_LOG_FILE = 'post-log.jsonl'
/** Touch this file in the storage directory to stop publisher posts without any tool call. */
export const POSTING_PAUSED_FILE = 'POSTING_PAUSED'

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM')

export const publishingPolicySchema = z.object({
  paused: z.boolean().default(false),
  pausedReason: z.string().max(200).optional(),
  /** Successful posts allowed in any rolling 24 hours, counting every access. */
  dailyCap: z.number().int().min(0).max(20).default(3),
  /** Local wall-clock window in `timeZone` when publisher posts are refused. Null disables. */
  quietHours: z
    .object({ start: hhmm, end: hhmm })
    .nullable()
    .default({ start: '22:00', end: '07:00' }),
  timeZone: z
    .string()
    .min(1)
    .max(64)
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat('en-AU', { timeZone: zone })
        return true
      } catch {
        return false
      }
    }, 'Unknown IANA time zone')
    .default(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
  /** Publisher image paths must resolve inside this directory (relative to storage). */
  mediaDir: z.string().min(1).max(500).default('drafts'),
})
export type PublishingPolicy = z.infer<typeof publishingPolicySchema>

export const publishingPolicyPatchSchema = z
  .object({
    paused: z.boolean(),
    pausedReason: z.string().max(200),
    dailyCap: z.number().int().min(0).max(20),
    quietHours: z.object({ start: hhmm, end: hhmm }).nullable(),
    timeZone: z.string().min(1).max(64),
    mediaDir: z.string().min(1).max(500),
  })
  .partial()
  .strict()
export type PublishingPolicyPatch = z.infer<typeof publishingPolicyPatchSchema>

export function readPublishingPolicy(storageDir: string): PublishingPolicy {
  let raw: unknown = {}
  try {
    raw = JSON.parse(readFileSync(join(storageDir, PUBLISHING_POLICY_FILE), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      // A damaged policy must never fail open into unlimited publishing.
      return publishingPolicySchema.parse({
        paused: true,
        pausedReason: 'Unreadable publishing-policy.json',
      })
  }
  const parsed = publishingPolicySchema.safeParse(raw)
  return parsed.success
    ? parsed.data
    : publishingPolicySchema.parse({ paused: true, pausedReason: 'Invalid publishing-policy.json' })
}

export function writePublishingPolicy(
  storageDir: string,
  patch: PublishingPolicyPatch,
): PublishingPolicy {
  const next = publishingPolicySchema.parse({
    ...readPublishingPolicy(storageDir),
    ...publishingPolicyPatchSchema.parse(patch),
  })
  if (!next.paused) delete next.pausedReason
  const path = join(storageDir, PUBLISHING_POLICY_FILE)
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify(next, null, 2), { mode: 0o600 })
  renameSync(temporary, path)
  return next
}

export interface PostLogRecord {
  at: string
  access: string
  tool: string
  outcome: 'posted' | 'refused' | 'failed'
  reason?: string
  audience?: string
  chars: number
  images: number
  /** First 16 hex of sha256(text): lets an operator match a draft without storing the text. */
  textSha256: string
  actionId?: string
  eventId?: string
}

export function appendPostLog(
  storageDir: string,
  record: Omit<PostLogRecord, 'at' | 'textSha256' | 'chars'> & { text: string; at?: Date },
): PostLogRecord {
  const { text, at, ...rest } = record
  const line: PostLogRecord = {
    at: (at ?? new Date()).toISOString(),
    ...rest,
    chars: text.length,
    textSha256: createHash('sha256').update(text).digest('hex').slice(0, 16),
  }
  const path = join(storageDir, POST_LOG_FILE)
  appendFileSync(path, `${JSON.stringify(line)}\n`, { mode: 0o600 })
  chmodSync(path, 0o600)
  return line
}

export function readPostLog(storageDir: string): PostLogRecord[] {
  let raw = ''
  try {
    raw = readFileSync(join(storageDir, POST_LOG_FILE), 'utf8')
  } catch {
    return []
  }
  const records: PostLogRecord[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      records.push(JSON.parse(line) as PostLogRecord)
    } catch {
      /* A torn final line from a crash is skipped, not fatal. */
    }
  }
  return records
}

const DAY_MS = 24 * 60 * 60_000

export function postsInLastDay(storageDir: string, now: Date): number {
  const since = now.getTime() - DAY_MS
  return readPostLog(storageDir).filter(
    (record) => record.outcome === 'posted' && Date.parse(record.at) > since,
  ).length
}

function minutesIn(zone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  return get('hour') * 60 + get('minute')
}

const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))

/** Whether `now` falls in the quiet window, which may wrap past midnight (22:00 to 07:00). */
export function inQuietHours(policy: PublishingPolicy, now: Date): boolean {
  if (!policy.quietHours) return false
  const start = toMinutes(policy.quietHours.start)
  const end = toMinutes(policy.quietHours.end)
  if (start === end) return false
  const current = minutesIn(policy.timeZone, now)
  return start < end ? current >= start && current < end : current >= start || current < end
}

/** Why a publisher post is refused right now, or undefined when it may go ahead. */
export function publishRefusal(storageDir: string, now = new Date()): string | undefined {
  if (existsSync(join(storageDir, POSTING_PAUSED_FILE)))
    return `Publishing is paused by the ${POSTING_PAUSED_FILE} file in this persona's storage.`
  const policy = readPublishingPolicy(storageDir)
  if (policy.paused)
    return `Publishing is paused by the owner's publishing policy${policy.pausedReason ? ` (${policy.pausedReason})` : ''}.`
  if (inQuietHours(policy, now))
    return `Quiet hours (${policy.quietHours!.start} to ${policy.quietHours!.end} ${policy.timeZone}). Try again after ${policy.quietHours!.end}.`
  const recent = postsInLastDay(storageDir, now)
  if (recent >= policy.dailyCap)
    return `Daily cap reached: ${recent} of ${policy.dailyCap} posts in the last 24 hours.`
  return undefined
}

/** Publisher image files must live under the policy's media directory inside storage. */
export function assertPublisherImagePath(storageDir: string, path: string) {
  const policy = readPublishingPolicy(storageDir)
  const root = resolve(storageDir, policy.mediaDir)
  const target = resolve(storageDir, path)
  const inside = relative(root, target)
  if (!inside || inside.startsWith('..') || isAbsolute(inside))
    throw new Error(
      `heard_publishing_policy: Publisher images must be files inside ${policy.mediaDir}/ in this persona's storage. No post was made.`,
    )
}

export function publishingStatus(storageDir: string, now = new Date()) {
  const policy = readPublishingPolicy(storageDir)
  return {
    policy,
    killSwitch: existsSync(join(storageDir, POSTING_PAUSED_FILE)),
    postsInLast24h: postsInLastDay(storageDir, now),
    quietNow: inQuietHours(policy, now),
    refusal: publishRefusal(storageDir, now) ?? null,
  }
}
