import 'server-only'
import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  backupCodes,
  equalSecret,
  emailCode,
  securityHash,
  verifyTotp,
  totpSecret,
} from './security-crypto'
import type { SecurityAccount, SecurityChallenge, SecurityStore } from './security-store'

import {
  CONFIRMATION_MS,
  settingsProof,
  readSettingsProof,
  type SettingsSession,
} from './settings-confirmation'

const PASSWORD = z.string().min(1).max(1024)
const NEW_PASSWORD = z.string().min(12).max(1024)
const CODE = z.string().trim().min(1).max(128)
const USERNAME = z.string().trim().min(1).max(255)
export const FACTOR = z
  .object({
    type: z.enum(['totp', 'sms', 'email', 'backup']),
    code: CODE,
    challengeId: z.string().uuid().optional(),
  })
  .strict()
const STEP = { password: PASSWORD.optional(), factor: FACTOR.optional() }
export const SECURITY_ACTION = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('login'),
      username: USERNAME,
      password: PASSWORD,
      deviceId: z.string().min(1).max(255).optional(),
      factor: FACTOR.optional(),
    })
    .strict(),
  z.object({ action: z.literal('sms.delivery'), receipt: z.string().max(128) }).strict(),
  z.object({ action: z.literal('login.sms'), username: USERNAME, password: PASSWORD }).strict(),
  z.object({ action: z.literal('login.email'), username: USERNAME, password: PASSWORD }).strict(),
  z
    .object({
      action: z.literal('reset.start'),
      username: USERNAME,
      email: z.string().trim().email().max(254),
    })
    .strict(),
  z.object({ action: z.literal('reset.sms'), challengeId: z.string().uuid(), code: CODE }).strict(),
  z
    .object({ action: z.literal('reset.verify'), challengeId: z.string().uuid(), code: CODE })
    .strict(),
  z
    .object({
      action: z.literal('reset.finish'),
      challengeId: z.string().uuid(),
      code: CODE,
      newPassword: NEW_PASSWORD,
      factor: FACTOR.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('email.start'),
      email: z.string().trim().email().max(254),
      ...STEP,
    })
    .strict(),
  z
    .object({ action: z.literal('email.verify'), challengeId: z.string().uuid(), code: CODE })
    .strict(),
  z
    .object({
      action: z.literal('phone.start'),
      phone: z
        .string()
        .trim()
        .regex(/^\+[1-9]\d{7,14}$/),
      ...STEP,
    })
    .strict(),
  z
    .object({ action: z.literal('phone.verify'), challengeId: z.string().uuid(), code: CODE })
    .strict(),
  z.object({ action: z.enum(['emailFactor.start', 'emailFactor.disable']), ...STEP }).strict(),
  z
    .object({ action: z.literal('emailFactor.verify'), challengeId: z.string().uuid(), code: CODE })
    .strict(),
  z.object({ action: z.literal('totp.start'), ...STEP }).strict(),
  z
    .object({ action: z.literal('totp.verify'), challengeId: z.string().uuid(), code: CODE })
    .strict(),
  z.object({ action: z.literal('step.sms'), password: PASSWORD.optional() }).strict(),
  z.object({ action: z.literal('step.email'), password: PASSWORD.optional() }).strict(),
  z.object({ action: z.literal('settings.confirm'), ...STEP }).strict(),
  z.object({ action: z.literal('mfa.disable'), ...STEP }).strict(),
  z.object({ action: z.literal('backup.regenerate'), ...STEP }).strict(),
])
type Factor = z.infer<typeof FACTOR>
export class SecurityError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly methods?: string[],
  ) {
    super(message)
  }
}
export interface SecurityDeps {
  store: SecurityStore
  hashKey: string
  serverName: string
  now(): number
  encrypt(value: string): string
  decrypt(value: string): string
  login(
    userId: string,
    password: string,
    deviceId?: string,
  ): Promise<{ user_id: string; device_id: string; access_token: string }>
  logout(token: string): Promise<void>
  auditRecovery(userId: string): Promise<void>
  resetPassword(userId: string, password: string): Promise<void>
  send(
    channel: 'email' | 'sms',
    to: string,
    code: string,
    resetChallengeId?: string,
  ): Promise<number | void>
  smsDelivery(messageId: number): Promise<'pending' | 'delivered' | 'failed'>
}
const INVALID = 'The code is incorrect, expired, or already used. Request a new code if needed.'
export function securityUser(username: string, serverName: string): string {
  const name = username.trim().toLowerCase()
  const full = name.startsWith('@') ? name : `@${name}:${serverName}`
  const [local, domain, ...rest] = full.slice(1).split(':')
  if (!local || !/^[a-z0-9._=-]+$/.test(local) || domain !== serverName || rest.length)
    throw new SecurityError(400, 'Enter your heard username.')
  return full
}
function methods(a: SecurityAccount): string[] {
  return [
    ...(a.totp_secret ? ['totp'] : []),
    ...(a.sms_enabled ? ['sms'] : []),
    ...(a.email_enabled ? ['email'] : []),
    ...(a.backup_hashes.length ? ['backup'] : []),
  ]
}
export async function securitySummary(deps: SecurityDeps, user: string, session?: SettingsSession) {
  const a = await deps.store.account(user, true)
  if (!a) throw new Error('security_account_missing')
  const proof = readSettingsProof(deps.hashKey, user, session, a.version)
  const available = methods(a)
  const lastMethod = proof?.method
  return {
    confirmedUntil: proof && proof.until > deps.now() ? proof.until : 0,
    usualMethod:
      (lastMethod === 'sms' || lastMethod === 'totp' || lastMethod === 'email') &&
      available.includes(lastMethod)
        ? lastMethod
        : available[0],
    email: a.email,
    phone: a.phone,
    totpEnabled: !!a.totp_secret,
    smsEnabled: a.sms_enabled,
    emailEnabled: a.email_enabled,
    backupCodesRemaining: a.backup_hashes.length,
  }
}

/** Called only after the route verifies the infrastructure key and operator allowlist. */
export async function startOperatorRecovery(
  deps: SecurityDeps,
  user: string,
  email: string,
  ip: string,
) {
  await limit(deps, `ip:${ip}`, 60)
  await limit(deps, `reset:${user}`, 5, 3600)
  const a = await deps.store.account(user, true)
  if (!a) throw new Error('security_account_missing')
  // Never replace an enrolled recovery identity or bypass an existing factor.
  if (a.email || a.phone || methods(a).length)
    throw new SecurityError(409, 'This account already has recovery or verification configured.')
  await deps.auditRecovery(user)
  const { challengeId } = await challenge(deps, a, 'reset', email, 'email', email)
  return { challengeId, message: 'Enter the emailed code to choose a new password.' }
}
async function limit(deps: SecurityDeps, bucket: string, max = 10, seconds = 900) {
  if (!(await deps.store.rate(securityHash(deps.hashKey, 'rate', bucket), max, seconds)))
    throw new SecurityError(429, 'Too many attempts. Try again later.')
}
async function passwordCheck(deps: SecurityDeps, user: string, password: string) {
  // Never reuse an existing device for a step-up/password check.
  const session = await deps.login(user, password)
  await deps.logout(session.access_token)
  if (session.user_id !== user) throw new SecurityError(401, 'Wrong username, email or password.')
}
function hash(deps: SecurityDeps, id: string, code: string) {
  return securityHash(deps.hashKey, id, code)
}
async function challenge(
  deps: SecurityDeps,
  a: SecurityAccount,
  purpose: string,
  payload: string | null,
  channel?: 'email' | 'sms',
  recipient?: string,
) {
  const id = randomUUID(),
    code = emailCode()
  const row = {
    id,
    user_id: a.user_id,
    version: a.version,
    purpose,
    code_hash: hash(deps, id, code),
    payload: payload === null ? null : deps.encrypt(payload),
    expires_at: new Date(deps.now() + 600_000).toISOString(),
  }
  if (channel) await limit(deps, `send:${a.user_id}`, 5, 3600)
  await deps.store.createChallenge(row)
  if (channel && recipient) {
    try {
      const messageId = await deps.send(
        channel,
        recipient,
        code,
        purpose === 'reset' ? id : undefined,
      )
      if (channel === 'sms' && messageId) {
        const scope = messageId + '.' + Date.parse(row.expires_at)
        return {
          challengeId: id,
          deliveryReceipt: scope + '.' + hash(deps, 'sms-delivery-v1', scope),
        }
      }
    } catch (error) {
      await deps.store.invalidate(id)
      throw error
    }
  }
  return { challengeId: id }
}
async function sendEmailFactor(
  deps: SecurityDeps,
  account: SecurityAccount,
  purpose: 'login_email' | 'step_email',
) {
  if (!account.email_enabled || !account.email)
    throw new SecurityError(400, 'Email verification is not enabled.')
  return challenge(deps, account, purpose, null, 'email', account.email)
}

async function getChallenge(deps: SecurityDeps, id: string, purpose: string, user?: string) {
  const c = await deps.store.challenge(id)
  if (
    !c ||
    c.purpose !== purpose ||
    (user && c.user_id !== user) ||
    c.used_at ||
    c.attempts >= 5 ||
    Date.parse(c.expires_at) <= deps.now()
  )
    throw new SecurityError(400, INVALID)
  const a = await deps.store.account(c.user_id)
  if (!a || a.version !== c.version) throw new SecurityError(400, INVALID)
  return { c, a }
}
async function resetContinuation(deps: SecurityDeps, c: SecurityChallenge) {
  const challengeId = randomUUID(),
    code = randomBytes(32).toString('base64url')
  await deps.store.createChallenge({
    id: challengeId,
    user_id: c.user_id,
    version: c.version,
    purpose: 'reset',
    code_hash: hash(deps, challengeId, code),
    payload: c.payload,
    expires_at: c.expires_at,
  })
  return { challengeId, code }
}
function proof(
  deps: SecurityDeps,
  a: SecurityAccount,
  factor: Factor | undefined,
  purpose: string,
): Record<string, unknown> {
  if (factor?.type === 'totp' && a.totp_secret) {
    const step = verifyTotp(deps.decrypt(a.totp_secret), factor.code, deps.now())
    return step === null ? {} : { totp_step: step }
  }
  if (factor?.type === 'backup')
    return {
      backup_hash: hash(
        deps,
        `backup:${a.user_id}`,
        factor.code.toLowerCase().replace(/[-\s]/g, ''),
      ),
    }
  if (factor?.type === 'email') {
    if (
      !a.email_enabled ||
      !factor.challengeId ||
      (purpose !== 'login_sms' && purpose !== 'step_sms')
    )
      throw new SecurityError(400, 'Use another verification method.')
    return {
      email_id: factor.challengeId,
      email_hash: hash(deps, factor.challengeId, factor.code),
      email_purpose: purpose === 'login_sms' ? 'login_email' : 'step_email',
    }
  }
  if (factor?.type === 'sms' && factor.challengeId)
    return {
      sms_id: factor.challengeId,
      sms_hash: hash(deps, factor.challengeId, factor.code),
      sms_purpose: purpose,
    }
  return {}
}
function makeBackup(deps: SecurityDeps, user: string) {
  const codes = backupCodes()
  return { codes, hashes: codes.map((code) => hash(deps, `backup:${user}`, code)) }
}
async function authorize(
  deps: SecurityDeps,
  a: SecurityAccount,
  factor: Factor | undefined,
  purpose: string,
  change: Record<string, unknown> = {},
  c: SecurityChallenge | null = null,
  code: string | null = null,
  requireMfa = true,
) {
  const ok = await deps.store.authorize(
    a,
    proof(deps, a, factor, purpose),
    requireMfa,
    c,
    c && code !== null ? hash(deps, c.id, code) : null,
    change,
  )
  if (!ok) throw new SecurityError(400, INVALID)
}

/** The cookie secret and the enrolled factor are verified in the same database transaction. */
export async function beginOpenIdChallenge(
  deps: SecurityDeps,
  user: string,
  session: { user_id: string; device_id: string; access_token: string },
) {
  await limit(deps, 'login:' + user, 20)
  const account = await deps.store.account(user, true)
  if (!account) throw new Error('security_account_missing')
  const id = randomUUID()
  const secret = randomBytes(32).toString('base64url')
  await deps.store.createChallenge({
    id,
    user_id: user,
    version: account.version,
    purpose: 'openid_login',
    code_hash: hash(deps, id, secret),
    payload: deps.encrypt(JSON.stringify(session)),
    expires_at: new Date(deps.now() + 300_000).toISOString(),
  })
  return { id, secret }
}

export async function completeOpenIdChallenge(
  deps: SecurityDeps,
  pending: { id: string; secret: string; user: string },
  action: 'status' | 'sms' | 'finish',
  factor?: Factor,
) {
  const { a, c } = await getChallenge(deps, pending.id, 'openid_login', pending.user)
  if (hash(deps, c.id, pending.secret) !== c.code_hash) throw new SecurityError(401, INVALID)
  // The external provider may itself use email as its first factor.
  const available = methods(a).filter((method) => method !== 'email')
  if (a.email_enabled && !available.length)
    throw new SecurityError(403, 'Use your Heard password to sign in with an email code.')
  if (action === 'status') return { methods: available }
  if (action === 'sms') {
    if (!a.sms_enabled || !a.phone) throw new SecurityError(400, 'SMS verification is unavailable.')
    return challenge(deps, a, 'openid_sms', null, 'sms', a.phone)
  }
  if (factor) await limit(deps, 'openid-factor:' + a.user_id, 10)
  if (available.length && !factor)
    throw new SecurityError(401, 'Enter your verification code.', available)
  if (!c.payload) throw new SecurityError(401, INVALID)
  const session = z
    .object({
      user_id: z.literal(a.user_id),
      device_id: z.string().min(1),
      access_token: z.string().min(1),
    })
    .parse(JSON.parse(deps.decrypt(c.payload)))
  await authorize(deps, a, factor, 'openid_sms', {}, c, pending.secret)
  return {
    session,
    ...((a.sms_enabled || a.totp_secret || a.email_enabled) && factor
      ? {
          settingsCookie: settingsProof(
            deps.hashKey,
            a.user_id,
            session.access_token,
            a.version,
            deps.now() + CONFIRMATION_MS,
            factor.type,
          ),
        }
      : {}),
  }
}

export async function securityAction(
  deps: SecurityDeps,
  input: unknown,
  ip: string,
  actor: string | null = null,
  browser?: SettingsSession,
): Promise<Record<string, unknown>> {
  const parsed = SECURITY_ACTION.safeParse(input)
  if (!parsed.success)
    throw new SecurityError(400, 'Check the fields. New passwords need at least 12 characters.')
  const data = parsed.data
  if (data.action === 'sms.delivery') {
    // Reading one receipt confers no authority to verify a code or access an account.
    const parts = /^(\d{1,16})\.(\d{13})\.([a-f0-9]{64})$/.exec(data.receipt)
    if (!parts || !equalSecret(parts[3]!, hash(deps, 'sms-delivery-v1', parts[1] + '.' + parts[2])))
      throw new SecurityError(400, 'Invalid delivery receipt.')
    if (Number(parts[2]) <= deps.now()) return { status: 'expired' }
    // Keep polling independent of the sign-in and second-factor attempt limits.
    await limit(deps, 'sms-delivery:' + parts[1], 12, 60)
    return { status: await deps.smsDelivery(Number(parts[1])) }
  }
  await limit(deps, `ip:${ip}`, 60)
  if (data.action === 'login' || data.action === 'login.sms' || data.action === 'login.email') {
    const identifier = data.username.trim().toLowerCase()
    let user: string
    if (!identifier.startsWith('@') && identifier.includes('@')) {
      const resolved = z.string().email().safeParse(identifier).success
        ? await deps.store.userForEmail(identifier)
        : null
      if (!resolved) {
        await limit(deps, `login:${identifier}`, 20)
        throw new SecurityError(401, 'Wrong username, email or password.')
      }
      user = securityUser(resolved, deps.serverName)
    } else user = securityUser(identifier, deps.serverName)
    // Email and username attempts share the same account rate limit and MFA policy.
    await limit(deps, `login:${user}`, 20)
    const a = await deps.store.account(user)
    if (data.action === 'login' && (!a || !methods(a).length))
      return { session: await deps.login(user, data.password, data.deviceId) }
    await passwordCheck(deps, user, data.password)
    if (!a) throw new SecurityError(400, 'This verification method is unavailable.')
    if (data.action === 'login.email') return sendEmailFactor(deps, a, 'login_email')
    if (data.action === 'login.sms') {
      if (!a.sms_enabled || !a.phone)
        throw new SecurityError(400, 'SMS verification is not enabled.')
      return challenge(deps, a, 'login_sms', null, 'sms', a.phone)
    }
    if (!data.factor) throw new SecurityError(401, 'Enter your second-factor code.', methods(a))
    await authorize(deps, a, data.factor, 'login_sms')
    const session = await deps.login(user, data.password, data.deviceId)
    if (!a.sms_enabled && !a.totp_secret && !a.email_enabled) return { session }
    return {
      session,
      settingsCookie: settingsProof(
        deps.hashKey,
        user,
        session.access_token,
        a.version,
        deps.now() + CONFIRMATION_MS,
        data.factor.type,
      ),
    }
  }
  if (data.action === 'reset.start') {
    const user = securityUser(data.username, deps.serverName)
    await limit(deps, `reset:${user}`, 5, 3600)
    const a = await deps.store.account(user)
    let id = randomUUID()
    if (a?.email === data.email.toLowerCase()) {
      try {
        id = (await challenge(deps, a, 'reset', null, 'email', a.email)).challengeId
      } catch {
        /* Same public response whether no binding or delivery failed. */
      }
    }
    return {
      challengeId: id,
      message: 'If these details match a verified recovery email, a code has been sent.',
    }
  }
  if (
    data.action === 'reset.finish' ||
    data.action === 'reset.sms' ||
    data.action === 'reset.verify'
  ) {
    const { c, a } = await getChallenge(deps, data.challengeId, 'reset')
    await limit(deps, `reset-verify:${a.user_id}`, 15)
    if (data.action === 'reset.verify') {
      // Reveal enrolled methods only after atomically consuming a valid email proof.
      // The replacement proof retains the original expiry and account version.
      await authorize(deps, a, undefined, 'reset_sms', {}, c, data.code, false)
      const independent = methods(a).filter((method) => method !== 'email')
      if (a.email_enabled && !independent.length)
        throw new SecurityError(
          403,
          'Password recovery requires an unused backup code or another enrolled method.',
        )
      return { ...(await resetContinuation(deps, c)), methods: independent }
    }
    if (data.action === 'reset.sms') {
      // Atomically consume the email challenge before sending an SMS. Issue a
      // replacement email proof bound to the same account for the final reset.
      if (!a.sms_enabled || !a.phone)
        throw new SecurityError(400, 'SMS verification is not enabled.')
      await authorize(deps, a, undefined, 'reset_sms', {}, c, data.code, false)
      const continuation = await resetContinuation(deps, c)
      const { challengeId: smsChallengeId, ...tracking } = await challenge(
        deps,
        a,
        'reset_sms',
        null,
        'sms',
        a.phone,
      )
      return {
        ...continuation,
        smsChallengeId,
        ...tracking,
      }
    }
    // Invalidate all outstanding recovery/enrollment challenges after recovery.
    const change = {
      password_reset: true,
      // Assisted recovery proves the supplied email only when its code is consumed.
      ...(c.payload ? { email: z.string().email().parse(deps.decrypt(c.payload)) } : {}),
    }
    await authorize(deps, a, data.factor, 'reset_sms', change, c, data.code)
    await deps.resetPassword(a.user_id, data.newPassword)
    return {
      message:
        'Password changed. Log in with your new password. Existing devices and encryption keys are unchanged.',
    }
  }
  if (!actor) throw new SecurityError(401, 'Please sign in.')
  await limit(deps, `settings:${actor}`, 20)
  const a = await deps.store.account(actor, true)
  if (!a) throw new Error('security_account_missing')
  const saved = readSettingsProof(deps.hashKey, actor, browser, a.version)
  const recent = saved && saved.until > deps.now() ? saved : undefined
  const enrolled = !!(a.totp_secret || a.sms_enabled || a.email_enabled)
  // All configuration changes increment the version inside security_authorize.
  const carryProof = () =>
    browser && recent
      ? {
          settingsCookie: settingsProof(
            deps.hashKey,
            a.user_id,
            browser.token,
            a.version + 1,
            recent.until,
            recent.method,
          ),
        }
      : {}
  if (data.action === 'settings.confirm') {
    if (!browser?.token) throw new SecurityError(401, 'Please sign in.')
    if (enrolled) {
      if (!data.factor || !methods(a).includes(data.factor.type))
        throw new SecurityError(400, 'Choose an existing verification method.')
      await authorize(deps, a, data.factor, 'step_sms')
    } else {
      if (!data.password) throw new SecurityError(400, 'Enter your current password.')
      await passwordCheck(deps, actor, data.password)
    }
    const confirmedUntil = deps.now() + CONFIRMATION_MS
    return {
      confirmedUntil,
      settingsCookie: settingsProof(
        deps.hashKey,
        actor,
        browser.token,
        a.version,
        confirmedUntil,
        enrolled ? data.factor!.type : 'password',
      ),
    }
  }
  if (
    data.action === 'email.verify' ||
    data.action === 'emailFactor.verify' ||
    data.action === 'phone.verify' ||
    data.action === 'totp.verify'
  ) {
    const purpose = data.action.split('.')[0]!
    const { c, a: current } = await getChallenge(deps, data.challengeId, purpose, actor)
    if (!c.payload) throw new SecurityError(400, INVALID)
    const value = deps.decrypt(c.payload)
    let change: Record<string, unknown>
    let message: string
    let codeHash = hash(deps, c.id, data.code)
    if (data.action === 'totp.verify') {
      const step = verifyTotp(value, data.code, deps.now())
      // Incorrect authenticator codes still consume a bounded challenge attempt.
      codeHash = step === null ? 'invalid' : c.code_hash
      change = { totp_secret: deps.encrypt(value), totp_step: step ?? -1 }
      message = 'Authenticator connected.'
    } else if (data.action === 'emailFactor.verify') {
      if (value !== current.email) throw new SecurityError(400, INVALID)
      change = { email_enabled: true }
      message = 'Email sign-in codes enabled.'
    } else if (data.action === 'phone.verify') {
      change = { phone: value, sms_enabled: true }
      message = 'Mobile number verified.'
    } else {
      change = { email: value }
      message = 'Recovery email verified.'
    }
    const enrolling = data.action !== 'email.verify'
    const backups = enrolling && methods(current).length === 0 ? makeBackup(deps, actor) : undefined
    if (backups) change.backup_hashes = backups.hashes
    if (!(await deps.store.authorize(current, {}, false, c, codeHash, change)))
      throw new SecurityError(400, INVALID)
    return {
      message,
      ...(backups ? { backupCodes: backups.codes } : {}),
      ...(enrolling && current.version === a.version ? carryProof() : {}),
    }
  }
  if (data.action === 'step.sms' || data.action === 'step.email') {
    if (data.password) await passwordCheck(deps, actor, data.password)
    else if (!browser?.token) throw new SecurityError(401, 'Please sign in.')
    if (data.action === 'step.email') return sendEmailFactor(deps, a, 'step_email')
    if (!a.sms_enabled || !a.phone) throw new SecurityError(400, 'SMS verification is not enabled.')
    return challenge(deps, a, 'step_sms', null, 'sms', a.phone)
  }
  // Older clients still provide the password and factor together. Recovery email
  // retains its existing verification policy.
  const useRecent = !!recent && data.action !== 'email.start'
  if (!useRecent) {
    if (!data.password) throw new SecurityError(428, 'Confirm your identity to continue.')
    await passwordCheck(deps, actor, data.password)
  }
  if (data.action === 'mfa.disable') {
    await authorize(deps, a, data.factor, 'step_sms', { disable: true }, null, null, !useRecent)
    return { message: 'Two-step verification disabled. Backup codes have been revoked.' }
  }
  if (data.action === 'emailFactor.disable') {
    if (!a.email_enabled || !(a.sms_enabled || a.totp_secret))
      throw new SecurityError(400, 'Use Turn off two-step verification to remove your last method.')
    await authorize(
      deps,
      a,
      data.factor,
      'step_sms',
      { email_enabled: false },
      null,
      null,
      !useRecent,
    )
    return { ...carryProof(), message: 'Email sign-in codes turned off.' }
  }
  if (data.action === 'backup.regenerate') {
    if (!methods(a).length) throw new SecurityError(400, 'Enable two-step verification first.')
    const backups = makeBackup(deps, actor)
    await authorize(
      deps,
      a,
      data.factor,
      'step_sms',
      { backup_hashes: backups.hashes },
      null,
      null,
      !useRecent,
    )
    return {
      ...carryProof(),
      backupCodes: backups.codes,
      message: 'Save these codes. Previous backup codes no longer work.',
    }
  }
  await authorize(deps, a, data.factor, 'step_sms', {}, null, null, !useRecent)
  if (data.action === 'emailFactor.start') {
    if (!a.email) throw new SecurityError(400, 'Verify your recovery email first.')
    return challenge(deps, a, 'emailFactor', a.email, 'email', a.email)
  }
  if (data.action === 'email.start')
    return challenge(deps, a, 'email', data.email.toLowerCase(), 'email', data.email.toLowerCase())
  if (data.action === 'phone.start')
    return challenge(deps, a, 'phone', data.phone, 'sms', data.phone)
  const secret = totpSecret()
  return {
    ...(await challenge(deps, a, 'totp', secret)),
    secret,
    uri: `otpauth://totp/${encodeURIComponent(`heard:${actor}`)}?secret=${secret}&issuer=heard&algorithm=SHA1&digits=6&period=30`,
  }
}
