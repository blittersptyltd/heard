'use client'

import type { HeardClient } from '@heard/core'
import { useId, useState } from 'react'
import { filterAs, saveFilterAs, type FilterAs } from '@/lib/client/filter-as'
import { CreatePostDialog } from './create-post-dialog'
import type { PageOption } from './page-options-menu'

type Target = { heard: HeardClient; actor: string; label: string }
const choices = {
  default: ['Use profile default', 'Follow the account’s own settings.'],
  automated: ['Automated', 'Hidden by “Hide automated accounts” and “Human only”.'],
  organisation: ['Organisation', 'Hidden when you select “Human only”.'],
} as const

function FilterDialog({ heard, actor, label, close }: Target & { close: () => void }) {
  const group = useId()
  const [kind, setKind] = useState(() => filterAs(heard, actor))
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  async function save() {
    setSaving(true)
    setFailed(false)
    try {
      await saveFilterAs(heard, actor, kind)
      close()
    } catch {
      setSaving(false)
      setFailed(true)
    }
  }

  return (
    <CreatePostDialog
      hideTrigger
      openRequested
      title="Filter this account"
      context={label}
      className="post-audience-dialog pointer-events-auto text-left text-base font-normal"
      initialFocus="input:checked"
      onRequestClose={close}
      closeDisabled={saving}
    >
      {() => (
        <div data-swipe-ignore="" className="space-y-3">
          <p className="text-sm">
            Only your feed filters change. The public profile and its badges stay the same.
          </p>
          <fieldset disabled={saving}>
            <legend className="sr-only">Account type for my filters</legend>
            {(Object.keys(choices) as FilterAs[]).map((value) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 py-2">
                <input
                  type="radio"
                  name={group}
                  value={value}
                  checked={kind === value}
                  onChange={() => setKind(value)}
                />
                <span>
                  {choices[value][0]}
                  <span className="block text-sm opacity-75">{choices[value][1]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {failed && <p role="alert">Could not save your filter. Try again.</p>}
          <button
            type="button"
            className="heard-glass-action min-h-11 w-full rounded-full px-4 text-sm disabled:opacity-50"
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

export function useFilterAsOption(target: Target, blocked?: string) {
  const [open, setOpen] = useState(false)
  const kind = filterAs(target.heard, target.actor)
  const option: PageOption = {
    id: 'filter-as',
    label: kind === 'default' ? 'Filter this account…' : 'Filter as · ' + choices[kind][0],
    description: blocked ?? target.label,
    disabled: !!blocked,
    onSelect: () => setOpen(true),
  }
  return {
    option,
    dialog: open && <FilterDialog key={target.actor} {...target} close={() => setOpen(false)} />,
  }
}

export function ProfileFilter(target: Target) {
  const { option, dialog } = useFilterAsOption(target)
  if (target.actor === target.heard.userId) return null
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className="min-h-11 text-left text-sm underline underline-offset-4"
        onClick={option.onSelect}
      >
        {option.label}
        <span className="sr-only"> for {target.label}</span>
      </button>
      {dialog}
    </>
  )
}
