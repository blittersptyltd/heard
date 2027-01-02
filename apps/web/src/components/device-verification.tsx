import { AuthShell, SecondaryButton, PrimaryButton, FormError } from './auth-form'
import type { ApprovalOption } from '@/lib/client/approval-options'

export type VerificationStep =
  ApprovalOption | 'checking' | 'waiting' | 'done' | 'timeout' | 'error'

const instructions: Record<VerificationStep, string> = {
  available: 'Choose how to unlock your older encrypted messages.',
  checking: 'Checking your verification options…',
  none: 'We couldn’t find another verified device. Use your recovery key to verify this one and unlock your older messages.',
  inactive:
    'Your other device hasn’t been active recently. You can use your recovery key or ask that device to approve this sign-in.',
  unknown:
    'We couldn’t check your other devices. Use your recovery key, or ask a device where you already use Heard to approve this sign-in.',
  waiting:
    'Waiting for approval. Open Heard on a verified device and tap Approve. If you can’t access it, use your recovery key.',
  done: 'Approved. Loading your messages…',
  timeout: 'No device approved in time. Use your recovery key or try again.',
  error: 'We couldn’t request approval. Use your recovery key or try again.',
}

export function DeviceVerification({
  step,
  notice,
  onUnlock,
  unlocking,
  error,
  onRetry,
  onSkip,
}: {
  step: VerificationStep
  notice: string | null
  onUnlock?: () => void
  unlocking?: boolean
  error?: string
  onRetry: () => void
  onSkip: () => void
}) {
  const waiting = step === 'waiting'
  const manual = step === 'available' || step === 'unknown' || step === 'inactive'
  return (
    <AuthShell
      title={
        step === 'checking'
          ? 'Verify this device'
          : waiting
            ? 'Approve this device'
            : 'You’re signed in'
      }
    >
      <p
        role="status"
        data-testid="approve-state"
        className="mt-3 text-gray-600 dark:text-gray-300"
      >
        {unlocking
          ? 'Unlocking your messages…'
          : onUnlock
            ? 'Unlock your older messages with Face ID, a fingerprint or your screen lock. You can also choose another method.'
            : instructions[step]}
      </p>
      {waiting && notice && (
        <p role="status" className="mt-3 text-sm text-gray-600 dark:text-gray-300">
          {notice}
        </p>
      )}
      {!unlocking && step !== 'done' && (
        <>
          <div className="mt-6 space-y-3">
            {onUnlock && (
              <PrimaryButton type="button" onClick={onUnlock}>
                Use your passkey
              </PrimaryButton>
            )}
            <FormError message={error ?? null} />
            {/* Leave the waiting client behind when switching to key recovery. */}
            <a
              href="/recovery/restore"
              className={
                onUnlock
                  ? 'flex min-h-12 items-center justify-center rounded-full border text-center'
                  : 'heard-glass-action flex min-h-12 items-center justify-center rounded-full bg-gray-900 px-3 text-center font-medium text-white dark:bg-gray-100 dark:text-gray-950'
              }
            >
              {waiting ? 'Use your recovery key instead' : 'Use your recovery key'}
            </a>
            {!waiting && step !== 'checking' && !(onUnlock && step === 'none') && (
              <SecondaryButton onClick={onRetry}>
                {manual
                  ? 'Ask another device'
                  : step === 'none'
                    ? 'Check devices again'
                    : 'Try again'}
              </SecondaryButton>
            )}
          </div>
          <a
            href="/recovery/restore?lost=1"
            className="mt-2 flex min-h-11 items-center justify-center text-sm underline"
          >
            {onUnlock ? 'I can’t use these methods' : 'I don’t have my recovery key'}
          </a>
          <div className="mt-4 border-t border-gray-200 pt-4 text-center dark:border-gray-800">
            <button
              type="button"
              onClick={onSkip}
              className="min-h-11 px-4 font-medium underline"
              aria-describedby="skip-hint"
            >
              Skip for now
            </button>
            <p id="skip-hint" className="text-sm text-gray-600 dark:text-gray-300">
              You can use Heard now. Older encrypted messages stay locked until you verify this
              device.
            </p>
          </div>
        </>
      )}
    </AuthShell>
  )
}
