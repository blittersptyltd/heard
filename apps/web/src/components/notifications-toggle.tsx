'use client'

import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import {
  disableNotifications,
  enableNotifications,
  notificationPreferences,
  restoreNotifications,
  type PushState,
} from '@/lib/client/push'
import { DEFAULT_PUSH_PREFERENCES, type PushPreferences } from '@/lib/push-preferences'

export function NotificationSettings({
  state,
  preferences,
  busy = false,
  loading = false,
  unavailable = false,
  error,
  onToggle,
  onChange,
  onRepair,
  onboarding = false,
}: {
  state: PushState
  preferences: PushPreferences
  busy?: boolean
  loading?: boolean
  unavailable?: boolean
  error?: string | null
  onToggle: () => void
  onRepair?: () => void
  onboarding?: boolean
  onChange: (preferences: PushPreferences) => void
}) {
  return (
    <section
      aria-label="Push notifications"
      className="rounded-2xl border border-gray-200 p-5 dark:border-gray-800"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="font-medium">Push notifications</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {loading
              ? 'Checking notifications…'
              : unavailable
                ? 'Could not verify notifications on this device.'
                : state === 'unsupported'
                  ? 'Push notifications aren’t available here. On iPhone, open Heard from your Home Screen.'
                  : state === 'denied'
                    ? 'Blocked. Allow notifications in your browser or phone settings.'
                    : state === 'on'
                      ? 'On for this device.'
                      : onboarding
                        ? 'Tap Turn on, then Allow when your device asks.'
                        : 'Off for this device.'}
          </p>
        </div>
        {state !== 'unsupported' && state !== 'denied' && (
          <button
            type="button"
            data-testid="notifications-toggle"
            disabled={busy || loading || unavailable}
            onClick={onToggle}
            className="min-h-11 shrink-0 rounded-full border border-gray-300 px-4 text-sm disabled:opacity-50 dark:border-gray-700"
          >
            {busy ? 'Saving…' : state === 'on' ? 'Turn off' : 'Turn on'}
          </button>
        )}
      </div>
      {onRepair && state === 'on' && (
        <button
          type="button"
          onClick={onRepair}
          disabled={busy || loading}
          className="mt-2 min-h-11 text-sm underline disabled:opacity-50"
        >
          Check connection
        </button>
      )}
      <fieldset disabled={busy || loading || unavailable} className="mt-5 space-y-1">
        <legend className="mb-2 text-sm text-gray-500 dark:text-gray-400">Notify me about</legend>
        {(
          [
            ['dms', 'Direct messages', 'Messages sent directly to you.'],
            ['comments', 'Comments', 'Comments on your posts.'],
            ['likes', 'Reactions', 'When someone reacts to your message, post or comment.'],
          ] as const
        ).map(([key, label, help]) => (
          <label key={key} className="flex min-h-14 cursor-pointer items-center gap-3 py-2">
            <input
              type="checkbox"
              checked={preferences[key]}
              data-testid={`push-${key}`}
              onChange={(event) => onChange({ ...preferences, [key]: event.target.checked })}
              className="h-5 w-5 shrink-0 accent-current"
            />
            <span className="min-w-0">
              <span className="block font-medium">{label}</span>
              <span className="block text-sm text-gray-500 dark:text-gray-400">{help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
        These choices apply across your devices. Alerts show the conversation or activity type,
        never private message text. Sign-in approval alerts are also sent when notifications are on
        for this device.
      </p>
      {loading && (
        <p role="status" className="mt-2 text-sm">
          Loading preferences…
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  )
}

export function NotificationsToggle({
  heard,
  onBusyChange,
  onboarding,
}: {
  onboarding?: boolean
  heard: HeardClient | null
  onBusyChange?: (busy: boolean) => void
}) {
  const [state, setState] = useState<PushState>('off')
  const [preferences, setPreferences] = useState(DEFAULT_PUSH_PREFERENCES)
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      if (!heard) return
      setLoading(true)
      setLoaded(false)
      setError(null)
      try {
        const [prefs, deviceState] = await Promise.all([
          notificationPreferences(heard),
          restoreNotifications(heard, { force: attempt > 0 }),
        ])
        if (active) {
          setState(deviceState)
          setPreferences(prefs)
          setLoaded(true)
        }
      } catch {
        if (active) setError('Could not check notifications. Try again.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard, attempt])

  async function change(next?: PushPreferences) {
    if (!heard || busy || loading || !loaded) return
    setBusy(true)
    onBusyChange?.(true)
    setError(null)
    const previous = preferences
    if (next) setPreferences(next)
    try {
      if (next) setPreferences(await notificationPreferences(heard, next))
      else if (state === 'on') {
        await disableNotifications(heard)
        setState('off')
      } else setState(await enableNotifications(heard))
    } catch {
      if (next) setPreferences(previous)
      setError('Could not update notifications. Your choices have not been changed. Try again.')
    } finally {
      setBusy(false)
      onBusyChange?.(false)
    }
  }
  return (
    <>
      <NotificationSettings
        state={state}
        onboarding={onboarding}
        preferences={preferences}
        busy={busy}
        loading={loading || !heard}
        error={error}
        unavailable={!loaded}
        onToggle={() => void change()}
        onChange={(next) => void change(next)}
        onRepair={() => setAttempt((value) => value + 1)}
      />
      {error && (
        <button
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
          className="min-h-11 px-3 text-sm underline"
        >
          Retry loading preferences
        </button>
      )}
    </>
  )
}
