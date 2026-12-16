'use client'

import { useId, useState } from 'react'
import { setContentWarningsEnabled, type HeardClient } from '@heard/core'
import { useContentWarnings } from '@/lib/client/use-content-warnings'
import { SettingsSection } from './workspace-layout'

export function PostVisibilitySettings({
  heard,
  disabled = false,
}: {
  heard: HeardClient | null
  disabled?: boolean
}) {
  const enabled = useContentWarnings(heard)
  const [pending, setPending] = useState<boolean | null>(null)
  const [failed, setFailed] = useState(false)
  const label = useId()
  const hint = useId()

  async function change(next: boolean) {
    if (!heard || pending !== null) return
    setPending(next)
    setFailed(false)
    try {
      await setContentWarningsEnabled(heard.matrix, next)
    } catch {
      setFailed(true)
    } finally {
      setPending(null)
    }
  }

  return (
    <SettingsSection
      title="Post visibility"
      description="This setting applies to your account on all devices."
      layout="split"
    >
      <div>
        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 h-5 w-5 shrink-0"
            aria-labelledby={label}
            aria-describedby={hint}
            checked={pending ?? enabled}
            disabled={!heard || disabled || pending !== null}
            onChange={(event) => void change(event.target.checked)}
          />
          <span>
            <span id={label} className="font-medium">
              Show content warnings
            </span>
            <span id={hint} className="settings-description block">
              Turn off to see posts without opening each warning. Sensitive media stays covered.
            </span>
          </span>
        </label>
        {pending !== null && (
          <p className="mt-2 text-sm" role="status">
            Saving…
          </p>
        )}
        {failed && (
          <p className="mt-2 text-sm text-red-700 dark:text-red-300" role="alert">
            Could not save your preference. Try again.
          </p>
        )}
      </div>
    </SettingsSection>
  )
}
