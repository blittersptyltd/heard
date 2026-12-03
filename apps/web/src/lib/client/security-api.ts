import { loadSession } from './session'
export interface Factor {
  type: 'totp' | 'sms' | 'email' | 'backup'
  code: string
  challengeId?: string
}
export interface SecuritySummary {
  confirmedUntil?: number
  usualMethod?: Factor['type']
  email: string | null
  phone: string | null
  totpEnabled: boolean
  emailEnabled?: boolean
  smsEnabled: boolean
  backupCodesRemaining: number
}
export interface SecurityResult {
  confirmedUntil?: number
  methods?: string[]
  message?: string
  challengeId?: string
  deliveryReceipt?: string
  smsChallengeId?: string
  code?: string
  secret?: string
  uri?: string
  backupCodes?: string[]
  session?: { user_id: string; device_id: string; access_token: string }
}
export class SecurityRequestError extends Error {
  constructor(
    message: string,
    readonly methods?: string[],
    readonly status?: number,
  ) {
    super(message)
  }
}
export async function securityRequest<T = SecurityResult>(
  body?: Record<string, unknown>,
  authenticated = false,
  signal?: AbortSignal,
): Promise<T> {
  try {
    const token = authenticated ? loadSession()?.accessToken : null
    const response = await fetch(authenticated ? '/api/security' : '/api/auth', {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw new Error('Could not reach account security.')
    const data = await response.json()
    if (!response.ok)
      throw new SecurityRequestError(
        typeof data.error === 'string' ? data.error : 'Could not complete the request.',
        data.methods,
        response.status,
      )
    return data as T
  } catch (error) {
    throw error instanceof Error ? error : new Error('Could not reach account security.')
  }
}
