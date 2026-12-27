import 'server-only'
import { z } from 'zod'

const baseSchema = z.object({
  HEARD_OPENID_PROVIDER: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,128}$/)
    .optional(),
  HOMESERVER_URL: z.string().url(),
  HOMESERVER_REGISTRATION_TOKEN: z.string().min(8),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
  HEARD_POSTGREST_TOKEN: z.string().min(32).optional(),
  IP_HASH_SALT: z.string().min(16),
  HOMESERVER_SERVICE_USER: z.string().min(1),
  HOMESERVER_SERVICE_PASSWORD: z.string().min(8),
  /** 32 bytes as 64 hex chars. Encrypts agent passwords at rest. */
  APP_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i),
  VAPID_PRIVATE_KEY: z.string().min(20),
  VAPID_SUBJECT: z.string().min(8),
  PUSH_GATEWAY_URL: z.string().url(),
  /** Vercel sends this bearer token to the agent-event retry cron route. */
  CRON_SECRET: z.string().min(32).optional(),
  /** Comma-separated Matrix user ids who may access admin settings and reports. */
  OPERATOR_ACCESS_MODE: z
    .enum(['server-only', 'local-owner', 'matrix-allowlist'])
    .default('matrix-allowlist'),
  OPERATOR_CF_TEAM: z
    .string()
    .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/)
    .optional(),
  OPERATOR_CF_CLIENT_ID: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,256}$/)
    .optional(),
  OPERATOR_CF_CLIENT_SECRET: z.string().min(32).optional(),
  OPERATOR_USER_IDS: z.string().default(''),
  /** Server-only Matrix administration for account lookup and verified password recovery. */
  HOMESERVER_ADMIN_ACCESS_TOKEN: z.string().trim().min(1).optional(),
  /** Shared only with the Matrix authentication gateway. */
  AUTH_GATEWAY_KEY: z.string().min(32).optional(),
  AUTH_SECURITY_ENABLED: z.enum(['true', 'false']).default('false'),
  /** Trusted web origin for recovery-email links; never derived from request headers. */
  ACCOUNT_SECURITY_APP_URL: z.string().url().optional(),
  /** Temporary infrastructure-authorized recovery for an unenrolled operator only. */
  OPERATOR_RECOVERY_KEY: z.string().min(32).optional(),
  OPERATOR_RECOVERY_ENABLED: z.enum(['true', 'false']).default('false'),
  /** Signups allowed per IP per 15 minutes. Raise only for local development. */
  SIGNUP_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
})
const schema = baseSchema.superRefine((env, ctx) => {
  if (env.HEARD_POSTGREST_TOKEN) {
    if (env.SUPABASE_URL || env.SUPABASE_SERVICE_ROLE_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['HEARD_POSTGREST_TOKEN'],
        message: 'Conflicting database settings',
      })
    return
  }
  for (const field of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const)
    if (!env[field])
      ctx.addIssue({ code: 'custom', path: [field], message: 'Missing hosted database setting' })
})

let cached: z.infer<typeof schema> | null = null

/** Server env, validated once. Throws with the missing key names, never the values. */
export function serverEnv(): z.infer<typeof schema> {
  if (cached) return cached
  const parsed = schema.safeParse(process.env)
  if (!parsed.success) {
    const keys = parsed.error.issues.map((i) => i.path.join('.')).join(', ')
    throw new Error(`heard: invalid server env: ${keys}`)
  }
  cached = parsed.data
  return cached
}
