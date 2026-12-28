import { createHash, randomBytes, scrypt } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import QRCode from 'qrcode'
import { z } from 'zod'
import {
  cookieOptions,
  localOwnerSettings,
  readOwnerSession,
  seal,
  SESSION,
  unseal,
} from '@/lib/server/operator-sso'
import { serverCountry, setupMobile } from '@/lib/setup-country'
import { ownerSite } from '@/lib/server/owner-site'
import { backupCodes, equalSecret, totpSecret, verifyTotp } from '@/lib/server/security-crypto'
import { encryptSecret, decryptSecret } from '@/lib/server/secrets'
import { createAdminClient } from '@/lib/server/supabase-admin'

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers })
const refused = () =>
  reply(
    {
      error:
        'Setup is closed or the link expired. Sign in or issue a fresh setup link from the installer.',
    },
    403,
  )
const pendingCookie = '__Host-heard-owner-pending'
const pendingSeconds = 300
function clearPending(res: NextResponse) {
  res.cookies.set(pendingCookie, '', { ...cookieOptions, maxAge: 0 })
  return res
}
function retryPassword(error: string, status = 403) {
  return clearPending(reply({ error, restart: true }, status))
}
const digest = (input: string) => createHash('sha256').update(input).digest('hex')
const pass = z.string().min(14).max(256)
const otp = z
  .string()
  .trim()
  .regex(/^\d{6}$/)
const form = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), token: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.object({ action: z.literal('verify'), code: otp }),
  z.object({
    action: z.literal('launch'),
    name: z.string().trim().min(1).max(100),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9._-]{2,39}$/),
    email: z.string().trim().email().max(254).toLowerCase(),
    mobile: z.string().max(64),
    password: pass,
    site: z.object({
      country: z
        .string()
        .length(2)
        .refine((code) => !!serverCountry(code)),
      name: z.string().trim().min(1).max(80),
      description: z.string().trim().max(280),
      logo: z
        .string()
        .max(48000)
        .regex(/^(?:data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+)?$/),
      requests: z.boolean(),
    }),
  }),
  z
    .object({
      action: z.literal('password'),
      login: z.string().trim().toLowerCase().min(1).max(254),
      password: pass,
    })
    .strict(),
  z
    .object({
      action: z.literal('confirm'),
      challenge: z.string().regex(/^[a-f0-9]{32}$/),
      code: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^(?:[0-9]{6}|[a-f0-9]{24})$/),
    })
    .strict(),
  z.object({ action: z.literal('cancel-login') }).strict(),
])
function derive(password: string, salt: string) {
  return new Promise<string>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key.toString('hex')),
    ),
  )
}
const setupCookie = '__Host-heard-setup'
export async function GET(req: NextRequest) {
  const cfg = localOwnerSettings()
  if (!cfg) return reply({}, 404)
  const value = req.cookies.get(SESSION)?.value
  const identity = value ? await readOwnerSession(cfg, value).catch(() => null) : null
  const site = await ownerSite()
  return reply({
    owner: identity?.active === true && identity.role === 'owner',
    site: site && {
      name: site.name,
      description: site.description,
      logo: site.logo,
      requests: site.requests,
    },
  })
}

export async function POST(req: NextRequest) {
  const cfg = localOwnerSettings()
  if (!cfg) return reply({}, 404)
  if (
    req.headers.get('origin') !== cfg.origin ||
    !req.headers.get('content-type')?.startsWith('application/json')
  )
    return reply({}, 403)
  try {
    const raw = await req.text()
    if (raw.length > 56000) return reply({}, 413)
    const body = JSON.parse(raw)
    const parsed = form.safeParse(body)
    if (!parsed.success) {
      if (body?.action === 'login')
        return retryPassword('Refresh the page to use the new two-step sign-in.', 400)
      if (body?.action === 'password')
        return retryPassword(
          'Enter your owner email or username and a password of 14 to 256 characters.',
          400,
        )
      if (body?.action === 'confirm')
        return reply(
          { error: 'Enter six digits from your authenticator or a 24-character recovery code.' },
          400,
        )
      if (parsed.error.issues.some((issue) => issue.path.join('.') === 'site.country'))
        return reply({ error: 'Open the latest setup wizard and choose a server country.' }, 400)
      return reply({ error: 'Check the form fields and code and try again.' }, 400)
    }
    const input = parsed.data
    if (input.action === 'cancel-login') return clearPending(reply({ ok: true }))
    const now = Math.floor(Date.now() / 1000)
    const db = createAdminClient()
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const { data, error } = await db.rpc(name, args)
      if (error) throw Error('Database unavailable')
      return data
    }
    const signIn = async (identity: { email: string; sub: string }) => {
      const res = reply({ ok: true })
      res.cookies.set(
        SESSION,
        await seal(cfg, SESSION, { ...identity, enrolled: true }, now + 3600),
        { ...cookieOptions, maxAge: 3600 },
      )
      res.cookies.set(setupCookie, '', { ...cookieOptions, maxAge: 0 })
      return clearPending(res)
    }
    if (input.action === 'password') {
      const record = await rpc('begin_owner_login', { p_login: input.login })
      // A missing record can also mean the database rate limit was reached.
      // Do not run scrypt again for a throttled login.
      const [salt, hash] = record?.password_hash.split(':') ?? []
      if (!record || !equalSecret(await derive(input.password, salt), hash)) {
        return retryPassword(
          'Check your server owner email or username and password. After repeated attempts, wait five minutes.',
        )
      }
      // The browser holds no password or factor between steps. A fresh attempt in
      // another tab invalidates this tab's challenge. Only finish_owner_login can sign in.
      const challenge = randomBytes(16).toString('hex')
      const res = reply({ challenge })
      const pending = {
        challenge,
        login: input.login,
        subject: record.subject,
        binding: digest(record.password_hash + ':' + record.factor),
      }
      res.cookies.set(
        pendingCookie,
        await seal(cfg, pendingCookie, pending, now + pendingSeconds),
        { ...cookieOptions, maxAge: pendingSeconds },
      )
      return res
    }
    if (input.action === 'confirm') {
      const pending = await unseal(
        cfg,
        pendingCookie,
        req.cookies.get(pendingCookie)?.value ?? '',
      ).catch(() => null)
      if (!pending || typeof pending.login !== 'string')
        return retryPassword('This sign-in expired or changed. Enter your password again.')
      if (pending.challenge !== input.challenge)
        return reply(
          { error: 'Sign-in restarted in another tab. Enter your password again.', restart: true },
          403,
        )
      // Reserve an attempt for every code submission using the shared database
      // limit, and check that the owner and credentials are still current.
      const record = await rpc('begin_owner_login', { p_login: pending.login })
      if (!record)
        return retryPassword('Sign-in is unavailable. Wait five minutes before trying again.', 429)
      if (
        pending.subject !== record.subject ||
        pending.binding !== digest(record.password_hash + ':' + record.factor)
      )
        return retryPassword('Your sign-in details changed. Enter your password again.')
      const recovery = input.code.length === 24
      const step = recovery ? null : verifyTotp(decryptSecret(record.factor), input.code)
      const codeError = () =>
        reply(
          {
            error: recovery
              ? 'That recovery code is incorrect or already used. Try another saved code.'
              : 'That code is incorrect, expired or already used. Enter a fresh code from Heard Admin.',
          },
          403,
        )
      if (!recovery && step === null) return codeError()
      const identity = await rpc('finish_owner_login', {
        p_subject: record.subject,
        p_step: step,
        p_code: recovery ? digest(input.code) : null,
      })
      return identity ? await signIn(identity) : codeError()
    }
    if (input.action === 'start') {
      const hash = digest(input.token)
      const info = await rpc('owner_setup_info', { p_digest: hash })
      if (!info) return refused()
      const secret = totpSecret()
      const issuer = 'Heard Admin'
      const uri =
        'otpauth://totp/' +
        encodeURIComponent(issuer) +
        ':' +
        encodeURIComponent(new URL(cfg.origin).host) +
        '?issuer=' +
        encodeURIComponent(issuer) +
        '&secret=' +
        secret
      const res = reply({
        ...info,
        secret,
        qr: await QRCode.toDataURL(uri, { width: 208, margin: 4 }),
      })
      res.cookies.set(setupCookie, await seal(cfg, setupCookie, { hash, secret }, now + 1800), {
        ...cookieOptions,
        maxAge: 1800,
      })
      return res
    }
    const session = await unseal(cfg, setupCookie, req.cookies.get(setupCookie)?.value ?? '').catch(
      () => null,
    )
    if (!session || typeof session.hash !== 'string' || typeof session.secret !== 'string')
      return refused()
    const hash = session.hash,
      secret = session.secret
    if (input.action === 'verify') {
      if (!(await rpc('owner_setup_info', { p_digest: hash }))) return refused()
      const step = verifyTotp(secret, input.code)
      if (step === null)
        return reply({ error: 'Check your authenticator and enter the current six digits.' }, 400)
      const codes = backupCodes()
      const res = reply({ codes })
      res.cookies.set(
        setupCookie,
        await seal(
          cfg,
          setupCookie,
          { hash, secret, step, recovery: codes.map(digest) },
          now + 900,
        ),
        { ...cookieOptions, maxAge: 900 },
      )
      return res
    }
    if (typeof session.step !== 'number' || !Array.isArray(session.recovery)) return refused()
    const info = await rpc('owner_setup_info', { p_digest: hash })
    if (!info || (info.email && info.email !== input.email)) return refused()
    const phone = setupMobile(input.mobile, input.site.country)
    if (phone === null) return reply({ error: 'Check the mobile number and country code.' }, 400)
    const salt = randomBytes(16).toString('hex')
    const identity = await rpc('finish_owner_setup', {
      p_digest: hash,
      p_owner: {
        issuer: cfg.issuer,
        name: input.name,
        username: input.username,
        email: input.email,
        mobile: phone ? phone.number : null,
        site: input.site,
        password_hash: salt + ':' + (await derive(input.password, salt)),
        factor: encryptSecret(secret),
        step: session.step,
        recovery: session.recovery,
      },
    })
    return identity ? await signIn(identity) : refused()
  } catch {
    return reply({ error: 'Could not complete this step. Check server health and try again.' }, 503)
  }
}
