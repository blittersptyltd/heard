import 'server-only'
import { NextResponse } from 'next/server'
import { equalSecret, securityHash } from './security-crypto'

export const CONFIRMATION_COOKIE = 'heard_mfa_settings'
export const CONFIRMATION_MS = 5 * 60_000
type Method = 'totp' | 'sms' | 'email' | 'backup' | 'password'
export type SettingsSession = { token: string; cookie?: string }

// Bind the proof to the exact Matrix session and the security configuration it verified.
// The timestamp is fixed when identity is proven, including when carrying a proof across an edit.
export function settingsProof(
  key: string,
  user: string,
  token: string,
  version: number,
  until: number,
  method: Method,
) {
  const data = [version, until, method].join('.')
  return (
    data + '.' + securityHash(key, 'settings-confirmation-v1', JSON.stringify([user, token, data]))
  )
}

export function readSettingsProof(
  key: string,
  user: string,
  session: SettingsSession | undefined,
  version: number,
) {
  if (!session?.token || !session.cookie) return
  const match = /^(\d+)\.(\d{13})\.(totp|sms|email|backup|password)\.[0-9a-f]{64}$/.exec(
    session.cookie,
  )
  if (!match || Number(match[1]) !== version) return
  const until = Number(match[2]),
    method = match[3] as Method
  if (!equalSecret(session.cookie, settingsProof(key, user, session.token, version, until, method)))
    return
  return { until, method }
}

export function securityResponse(result: Record<string, unknown>) {
  const { settingsCookie, ...body } = result
  const response = NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
  if (typeof settingsCookie === 'string')
    response.cookies.set(CONFIRMATION_COOKIE, settingsCookie, {
      path: '/api/security',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
    })
  return response
}
