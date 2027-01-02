'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { HeardClient } from '@heard/core'
import { appleMobile, standalone, type WelcomeStep } from '@/lib/client/welcome-steps'
import { HeardMark } from './heard-mark'
import { PrimaryButton, SecondaryButton } from './auth-form'
import { InviteContent } from './invite-dialog'
import { NotificationsToggle } from './notifications-toggle'

const steps = {
  profile: [
    'Update your profile',
    'Choose the name friends will recognise. Tap the circle to add a photo if you like.',
  ],
  install: [
    'Add Heard to your Home Screen',
    'Open Heard from its own icon. On iPhone and iPad, you’ll need the app for notifications.',
  ],
  notifications: [
    'Choose your notifications',
    'Choose which alerts you want. You can change them later in Notifications under Preferences.',
  ],
  invite: [
    'Invite friends',
    'Choose one friend at a time. Check their details before you send the invitation.',
  ],
} as const

export function WelcomeFrame({
  step,
  children,
  intro,
}: {
  step: WelcomeStep
  children: ReactNode
  intro?: string
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const index = Object.keys(steps).indexOf(step)
  const [title, description] = steps[step]
  useEffect(() => {
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [step])
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center px-5 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8">
      <div className="mb-5 flex items-center justify-between gap-4">
        <span className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <HeardMark size={40} />
          <span aria-hidden="true">heard</span>
        </span>
        <span id="welcome-progress" className="text-sm text-gray-600 dark:text-gray-300">
          Step {index + 1} of 4
        </span>
      </div>
      <div className="mb-7 flex gap-2" aria-hidden="true">
        {Object.keys(steps).map((key, i) => (
          <span
            key={key}
            className={
              'h-1 flex-1 rounded-full ' +
              (i <= index ? 'bg-[#815328] dark:bg-[#e7c397]' : 'bg-gray-200 dark:bg-gray-800')
            }
          />
        ))}
      </div>
      <h1
        ref={heading}
        tabIndex={-1}
        aria-describedby="welcome-progress"
        className="text-2xl font-semibold tracking-tight outline-none"
      >
        {title}
      </h1>
      <p className="mt-2 mb-6 text-gray-600 dark:text-gray-300">{intro ?? description}</p>
      {children}
    </main>
  )
}

export function InstallGuide({ ios, installed }: { ios: boolean; installed: boolean }) {
  if (installed) return <p role="status">You’re already using the Heard app.</p>
  return (
    <div className="rounded-2xl border border-current/15 p-4 text-sm leading-relaxed">
      <h2 className="mb-3 font-semibold">On iPhone or iPad</h2>
      <ol className="list-decimal space-y-3 pl-5 marker:font-semibold">
        <li>
          Open {ios ? 'this page' : 'Heard'} in Safari. Tap <strong>Share</strong>{' '}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="inline h-5 w-5 align-text-bottom"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M8 9H5v12h14V9h-3M12 15V2m-4 4 4-4 4 4" />
          </svg>
          . You may need to tap <strong>More</strong> first.
        </li>
        <li>
          Scroll to <strong>Add to Home Screen</strong>. If you see <strong>Open as Web App</strong>
          , make sure it’s on. Tap <strong>Add</strong>.
        </li>
        <li>
          Open Heard from the new icon. Sign in again if asked, then turn on notifications there.
        </li>
      </ol>
      {!ios && (
        <p className="mt-4 border-t border-current/15 pt-3">
          On Android, open Chrome’s menu and choose <strong>Add to Home screen</strong> or{' '}
          <strong>Install app</strong>. On a computer, you can continue in your browser.
        </p>
      )}
    </div>
  )
}

export function WelcomeExtras({
  heard,
  step,
  go,
  saving,
}: {
  saving: boolean
  heard: HeardClient
  step: Exclude<WelcomeStep, 'profile'>
  go: (step: WelcomeStep | 'done') => void
}) {
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const ios = appleMobile()
  const installed = standalone()
  const needsApp = ios && !installed
  const previous =
    step === 'invite' ? 'notifications' : step === 'notifications' ? 'install' : 'profile'
  return (
    <WelcomeFrame
      step={step}
      intro={
        step === 'notifications' && needsApp
          ? 'Open Heard from your Home Screen to get alerts on this device.'
          : undefined
      }
    >
      <fieldset disabled={saving} aria-busy={saving} className="min-w-0">
        {step === 'install' && <InstallGuide ios={ios} installed={installed} />}
        {step === 'notifications' &&
          (needsApp ? (
            <div className="space-y-3">
              <p>If you prefer, you can turn alerts on later in Notifications under Preferences.</p>
              <SecondaryButton onClick={() => go('install')}>
                Show Safari instructions
              </SecondaryButton>
            </div>
          ) : (
            <NotificationsToggle heard={heard} onboarding onBusyChange={setBusy} />
          ))}
        {step === 'invite' && (
          <InviteContent
            heard={heard}
            onboarding
            onBusyChange={setBusy}
            onSentConfirmation={() => setSent(true)}
          />
        )}
        <div className="mt-6 space-y-2">
          {step === 'invite' ? (
            <SecondaryButton disabled={busy} onClick={() => go('done')}>
              {saving ? 'Saving…' : sent ? 'Finish' : 'Skip for now'}
            </SecondaryButton>
          ) : (
            <PrimaryButton
              type="button"
              disabled={busy}
              onClick={() => go(step === 'install' ? 'notifications' : 'invite')}
            >
              {saving
                ? 'Saving…'
                : step === 'notifications' && needsApp
                  ? 'Set up later'
                  : 'Continue'}
            </PrimaryButton>
          )}
          <div className="flex flex-wrap justify-between gap-1 text-sm">
            <button
              type="button"
              className="min-h-11 px-2 underline disabled:opacity-50"
              disabled={busy}
              onClick={() => go(previous)}
            >
              Back
            </button>
            {step !== 'invite' && (
              <button
                type="button"
                className="min-h-11 px-2 underline disabled:opacity-50"
                disabled={busy}
                onClick={() => go('done')}
              >
                Skip remaining steps
              </button>
            )}
          </div>
        </div>
      </fieldset>
    </WelcomeFrame>
  )
}
