'use client'

import type { HeardClient } from '@heard/core'
import { useId, useState } from 'react'
import {
  frequencies,
  frequency,
  saveFrequency,
  type Frequency,
} from '@/lib/client/profile-frequency'
import { CreatePostDialog } from './create-post-dialog'
import type { PageOption } from './page-options-menu'

type Target = { heard: HeardClient; source: string; label: string }

function FrequencyDialog({ heard, source, label, close }: Target & { close: () => void }) {
  const group = useId()
  const [mode, setMode] = useState(() => frequency(heard, source))
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  async function save() {
    setSaving(true)
    setFailed(false)
    try {
      await saveFrequency(heard, source, mode)
      close()
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }
  return (
    <CreatePostDialog
      hideTrigger
      openRequested
      title="Posts in Latest"
      context={label}
      className="post-audience-dialog pointer-events-auto text-left text-base font-normal"
      initialFocus="input"
      onRequestClose={close}
      closeDisabled={saving}
    >
      {() => (
        <div className="space-y-3" data-swipe-ignore="">
          <fieldset disabled={saving}>
            <legend className="sr-only">How many posts to show</legend>
            {(Object.keys(frequencies) as Frequency[]).map((value) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 py-2">
                <input
                  type="radio"
                  name={group}
                  value={value}
                  checked={mode === value}
                  onChange={() => setMode(value)}
                />
                <span>
                  {frequencies[value]}
                  {value === 'highlights' && (
                    <span className="block text-sm opacity-70">
                      Their newest post, plus the post from the last 24 hours with the most likes
                      and comments combined, if different.
                    </span>
                  )}
                  {value === 'daily' && (
                    <span className="block text-sm opacity-70">
                      The newest post each day in your local time.
                    </span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
          <p className="text-sm opacity-75">
            Only Latest changes. You can still see all posts on the profile and in Followed.
          </p>
          {failed && <p role="alert">Could not save this preference. Try again.</p>}
          <button
            type="button"
            className="heard-glass-action w-full rounded-full px-4 text-sm disabled:opacity-50"
            disabled={saving}
            onClick={save}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      )}
    </CreatePostDialog>
  )
}

export function useFrequencyOption(target: Target, blocked?: string) {
  const [open, setOpen] = useState(false)
  const current = frequency(target.heard, target.source)
  const option: PageOption = {
    id: 'frequency',
    label: current === 'all' ? 'Show fewer posts…' : 'Manage posts in Latest…',
    description: blocked ?? target.label,
    disabled: !!blocked,
    onSelect: () => setOpen(true),
  }
  return {
    current,
    option,
    dialog: open && (
      <FrequencyDialog key={target.source} {...target} close={() => setOpen(false)} />
    ),
  }
}

export function ProfileFrequency(target: Target) {
  const { current, option, dialog } = useFrequencyOption(target)
  return (
    <>
      <button
        type="button"
        className="min-h-11 text-left text-sm underline underline-offset-4"
        aria-haspopup="dialog"
        onClick={option.onSelect}
      >
        Posts in Latest · {frequencies[current]}
        <span className="sr-only"> for {target.label}</span>
      </button>
      {dialog}
    </>
  )
}
