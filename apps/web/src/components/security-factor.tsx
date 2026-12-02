'use client'
import { Field } from './auth-form'
import { SmsCodeButton } from './sms-code-button'
import type { Factor, SecurityResult } from '@/lib/client/security-api'
export function SecurityFactor({
  value,
  onChange,
  onSendSms,
  busy,
  canSendSms = true,
  methods = ['totp', 'sms', 'backup'],
}: {
  value: Factor
  onChange: (value: Factor) => void
  onSendSms: () => Promise<SecurityResult | void>
  canSendSms?: boolean
  busy: boolean
  methods?: string[]
}) {
  return (
    <fieldset className="space-y-3 rounded-lg border border-gray-200 p-4 dark:border-gray-700">
      <legend className="px-1 text-sm font-medium">Two-step verification</legend>
      <label className="block text-sm">
        Verification method
        <select
          aria-label="Verification method"
          className="mt-1 w-full rounded-lg border border-gray-300 bg-white p-3 text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
          value={value.type}
          disabled={busy}
          onChange={(e) => onChange({ type: e.target.value as Factor['type'], code: '' })}
        >
          {methods.includes('totp') && <option value="totp">Authenticator app</option>}
          {methods.includes('sms') && <option value="sms">Text message</option>}
          {methods.includes('backup') && <option value="backup">Backup code</option>}
        </select>
      </label>
      {value.type === 'sms' && (
        <SmsCodeButton
          disabled={busy || !canSendSms}
          onSend={onSendSms}
          challengeId={value.challengeId}
        />
      )}
      <Field
        label={value.type === 'backup' ? 'Backup code' : 'Verification code'}
        hint={
          value.type === 'backup'
            ? 'Enter one unused code from the set you saved in your password manager or another safe place. If you no longer have it, choose another verification method above.'
            : undefined
        }
        id="second-factor-code"
        value={value.code}
        onChange={(code) => onChange({ ...value, code })}
        autoComplete="one-time-code"
      />
    </fieldset>
  )
}
