'use client'

import { useId, useState } from 'react'
import { setContentWarningsEnabled, setSensitiveMediaCovered, type HeardClient } from '@heard/core'
import { useContentWarnings, useCoverSensitiveMedia } from '@/lib/client/use-content-warnings'
import { SettingsSection } from './workspace-layout'

function VisibilityOption({
  label,
  hint,
  checked,
  disabled,
  save,
}: {
  label: string
  hint: string
  checked: boolean
  disabled: boolean
  save: (next: boolean) => Promise<void>
}) {
  const [pending, setPending] = useState<boolean | null>(null)
  const [failed, setFailed] = useState(false)
  const labelId = useId()
  const hintId = useId()

  async function change(next: boolean) {
    if (disabled || pending !== null) return
    setPending(next)
    setFailed(false)
    try {
      await save(next)
    } catch {
      setFailed(true)
    } finally {
      setPending(null)
    }
  }

  return (
    <div>
      <label className="flex min-h-11 cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 h-5 w-5 shrink-0"
          aria-labelledby={labelId}
          aria-describedby={hintId}
          checked={pending ?? checked}
          disabled={disabled || pending !== null}
          onChange={(event) => void change(event.target.checked)}
        />
        <span>
          <span id={labelId} className="font-medium">
            {label}
          </span>
          <span id={hintId} className="settings-description block">
            {hint}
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
  )
}

export function PostVisibilitySettings({
  heard,
  disabled = false,
}: {
  heard: HeardClient | null
  disabled?: boolean
}) {
  const warnings = useContentWarnings(heard)
  const coverMedia = useCoverSensitiveMedia(heard)
  return (
    <SettingsSection
      title="Post visibility"
      description="These settings apply to your account on all devices."
      layout="split"
    >
      <div className="space-y-5">
        <VisibilityOption
          label="Show content warnings"
          hint="Keep posts with a warning hidden until you choose Show."
          checked={warnings}
          disabled={!heard || disabled}
          save={async (next) => {
            if (heard) await setContentWarningsEnabled(heard.matrix, next)
          }}
        />
        <VisibilityOption
          label="Cover sensitive media"
          hint="Hide photos and videos marked as sensitive until you choose Show."
          checked={coverMedia}
          disabled={!heard || disabled}
          save={async (next) => {
            if (heard) await setSensitiveMediaCovered(heard.matrix, next)
          }}
        />
      </div>
    </SettingsSection>
  )
}
