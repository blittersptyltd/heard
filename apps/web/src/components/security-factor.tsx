'use client'
import { Field } from './auth-form'
import { VerificationCodeButton } from './verification-code-button'
import type { Factor, SecurityResult } from '@/lib/client/security-api'
export function SecurityFactor({
  value,
  onChange,
  onSendCode,
  busy,
  canSendCode = true,
  confirmation = false,
  methods = ['totp', 'sms', 'backup'],
}: {
  value: Factor
  onChange: (value: Factor) => void
  onSendCode: () => Promise<SecurityResult | void>
  confirmation?: boolean
  canSendCode?: boolean
  busy: boolean
  methods?: string[]
}) {
  const deliveredCode = value.type === 'sms' || value.type === 'email'
  const codeField = (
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
      disabled={deliveredCode && busy}
    />
  )
  return (
    <fieldset className="min-w-0 rounded-lg border border-gray-200 p-4 dark:border-gray-700">
      <legend className="px-1 text-sm font-medium">
        {confirmation ? 'Confirm it’s you' : 'Two-step verification'}
      </legend>
      <div
        className={`grid items-end gap-x-3 gap-y-3 ${deliveredCode ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-1'}`}
      >
        <label className="min-w-0 text-sm">
          Verification method
          <span className="relative mt-1 block">
            <select
              className="h-11 w-full appearance-none rounded-lg border border-gray-300 bg-white pl-3 pr-10 text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              value={value.type}
              disabled={busy}
              onChange={(e) => onChange({ type: e.target.value as Factor['type'], code: '' })}
            >
              {methods.includes('totp') && <option value="totp">Authenticator app</option>}
              {methods.includes('sms') && <option value="sms">Text message</option>}
              {methods.includes('email') && <option value="email">Email</option>}
              {methods.includes('backup') && <option value="backup">Backup code</option>}
            </select>
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
        </label>
        {deliveredCode ? (
          <VerificationCodeButton
            key={value.type}
            channel={value.type === 'email' ? 'email' : 'sms'}
            disabled={busy || !canSendCode}
            onSend={onSendCode}
            challengeId={value.challengeId}
          >
            {codeField}
          </VerificationCodeButton>
        ) : (
          codeField
        )}
      </div>
    </fieldset>
  )
}
