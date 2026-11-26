'use client'

import { useEffect, useId, useSyncExternalStore } from 'react'
import {
  APPEARANCE_KEY,
  DARK_BACKGROUND,
  LIGHT_BACKGROUND,
  parseAppearance,
  type Appearance,
} from '@/lib/appearance'

const CHANGE_EVENT = 'heard:appearance'
const SYSTEM_QUERY = '(prefers-color-scheme: dark)'

function getAppearance(): Appearance {
  return parseAppearance(document.documentElement.dataset.appearance)
}

function applyAppearance(choice: Appearance) {
  const dark = choice === 'dark' || (choice === 'auto' && matchMedia(SYSTEM_QUERY).matches)
  const root = document.documentElement
  root.dataset.appearance = choice
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

function subscribe(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener)
  return () => window.removeEventListener(CHANGE_EVENT, listener)
}

function getServerAppearance(): Appearance {
  return 'auto'
}

function getDarkAppearance() {
  return document.documentElement.classList.contains('dark')
}

function getServerDarkAppearance() {
  return false
}

/** Keep Auto and other open tabs in sync, independently of any settings screen. */
export function AppearanceSync() {
  const dark = useSyncExternalStore(subscribe, getDarkAppearance, getServerDarkAppearance)
  useEffect(() => {
    applyAppearance(getAppearance())
    const media = matchMedia(SYSTEM_QUERY)
    const onSystemChange = () => {
      if (getAppearance() === 'auto') applyAppearance('auto')
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === APPEARANCE_KEY || event.key === null) {
        applyAppearance(parseAppearance(event.newValue))
      }
    }
    media.addEventListener('change', onSystemChange)
    window.addEventListener('storage', onStorage)
    return () => {
      media.removeEventListener('change', onSystemChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  // React owns the live metadata so client navigation cannot restore a stale
  // server colour. Leave the server meta untouched until hydration: React uses
  // its attributes to find the hoisted element and would otherwise duplicate it.
  return <meta name="theme-color" content={dark ? DARK_BACKGROUND : LIGHT_BACKGROUND} />
}

const options = [
  {
    value: 'light',
    label: 'Light',
    path: 'M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4',
  },
  { value: 'dark', label: 'Dark', path: 'M20.9 13.2A9 9 0 0 1 10.8 3.1 9 9 0 1 0 20.9 13.2Z' },
  { value: 'auto', label: 'Auto', path: 'M4 4h16v12H4zM8 20h8m-4-4v4' },
] as const

export function AppearanceSelector({
  compact = false,
  hideLegend = false,
}: {
  compact?: boolean
  hideLegend?: boolean
}) {
  const choice = useSyncExternalStore(subscribe, getAppearance, getServerAppearance)
  const id = useId()
  return (
    <fieldset
      className={compact ? '' : 'rounded-2xl border border-gray-200 p-5 dark:border-gray-800'}
    >
      <legend
        className={
          hideLegend
            ? 'sr-only'
            : compact
              ? 'mb-2 text-sm text-gray-600 dark:text-gray-300'
              : 'px-1 font-medium'
        }
      >
        Appearance
      </legend>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-900">
        {options.map(({ value, label, path }) => (
          <label key={value} className="relative cursor-pointer">
            <input
              type="radio"
              name={`appearance-${id}`}
              value={value}
              checked={choice === value}
              className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
              onChange={() => {
                // A blocked or full store must not prevent an in-session choice.
                try {
                  localStorage.setItem(APPEARANCE_KEY, value)
                } catch {}
                applyAppearance(value)
              }}
            />
            <span className="flex min-h-11 items-center justify-center gap-2 rounded-lg text-sm text-gray-600 peer-checked:bg-white peer-checked:font-medium peer-checked:text-gray-900 peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-indigo-500 dark:text-gray-300 dark:peer-checked:bg-gray-700 dark:peer-checked:text-white">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {value === 'light' && <circle cx="12" cy="12" r="4" />}
                <path d={path} />
              </svg>
              {label}
            </span>
          </label>
        ))}
      </div>
      {!compact && (
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
          Auto follows your device. Your choice is saved in this browser.
        </p>
      )}
    </fieldset>
  )
}
