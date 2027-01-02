'use client'

import type { HeardClient } from '@heard/core'
import { useId, useState } from 'react'
import { filterAs, saveFilterAs, requestLabelReview, type FilterAs } from '@/lib/client/filter-as'
import { useServerLabels } from '@/lib/client/account-labels'
import { CreatePostDialog } from './create-post-dialog'
import type { PageOption } from './page-options-menu'

type Target = { heard: HeardClient; actor: string; label: string }
const choices = {
  automated: 'Automated',
  ai: 'AI',
  organisation: 'Organisation',
  default: 'Use account and server labels',
  incorrect: 'Report an incorrect label',
} as const

function FilterDialog({ heard, actor, label, close }: Target & { close: () => void }) {
  const group = useId()
  const current = filterAs(heard, actor)
  const server = useServerLabels(heard).get(actor)
  const [kind, setKind] = useState<FilterAs | 'incorrect'>(current)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [sent, setSent] = useState(false)
  const review = kind === 'automated' || kind === 'ai' || kind === 'incorrect'
  const wrong = kind === 'incorrect'
  async function save() {
    setSaving(true)
    setError('')
    try {
      if (review && !sent) {
        await requestLabelReview(heard, actor, kind, note.trim())
        setSent(true)
      }
      if (!wrong && kind !== current) {
        try {
          await saveFilterAs(heard, actor, kind)
        } catch {
          setError(
            review
              ? 'Moderators received your request. Try saving your personal label again.'
              : 'Could not save your label. Try again.',
          )
          return
        }
      }
      if (!review) close()
    } catch {
      setError('Could not notify moderators. Your label is unchanged. Try again.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <CreatePostDialog
      hideTrigger
      openRequested
      title="Label account"
      context={label}
      className="post-audience-dialog pointer-events-auto text-left text-base font-normal"
      initialFocus="input:checked"
      onRequestClose={close}
      closeDisabled={saving}
    >
      {() =>
        sent && !saving && !error ? (
          <div className="space-y-4">
            <p role="status">
              {wrong
                ? 'Moderators received your report.'
                : 'Your label is saved. Moderators received your request.'}{' '}
              Only moderators can change the label for everyone here.
            </p>
            <button
              className="heard-glass-action min-h-11 w-full rounded-full px-4"
              onClick={close}
            >
              Done
            </button>
          </div>
        ) : (
          <div data-swipe-ignore="" className="space-y-3">
            {server && <p className="text-sm">Server label · {choices[server]}</p>}
            <fieldset disabled={saving || sent}>
              <legend className="text-sm">
                Choose a label for your feed or ask moderators to correct one.
              </legend>
              {(Object.keys(choices) as (keyof typeof choices)[]).map((value) => (
                <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 py-2">
                  <input
                    type="radio"
                    name={group}
                    value={value}
                    checked={kind === value}
                    onChange={() => {
                      setKind(value)
                      setError('')
                    }}
                  />
                  {choices[value]}
                </label>
              ))}
            </fieldset>
            <p className="text-sm">
              {wrong
                ? 'Your feed stays the same.'
                : kind === 'default'
                  ? current === 'default'
                    ? 'Heard uses the labels on the account and any set by this server.'
                    : 'This clears your personal label. Server and account labels still apply.'
                  : 'Human will hide this account’s posts and reposts.'}{' '}
              {review
                ? 'Moderators will see your name, this account and your request. Only they can change the label for everyone on this server.'
                : 'This only changes your feed.'}
            </p>
            {review && (
              <label className="block text-sm">
                Note for moderators (optional)
                <textarea
                  className="mt-1 block w-full rounded-xl border bg-background p-3 text-base"
                  rows={2}
                  disabled={saving || sent}
                  maxLength={600}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Add a public source or explain what you noticed."
                />
              </label>
            )}
            {error && (
              <p role="alert" className="text-sm">
                {error}
              </p>
            )}
            <button
              type="button"
              className="heard-glass-action min-h-11 w-full rounded-full px-4 text-sm disabled:opacity-50"
              disabled={saving || (!review && kind === current)}
              onClick={save}
            >
              {saving
                ? 'Saving…'
                : sent
                  ? 'Retry save'
                  : wrong
                    ? 'Send report'
                    : review
                      ? kind === current
                        ? 'Request review'
                        : 'Save and notify moderators'
                      : 'Save'}
            </button>
          </div>
        )
      }
    </CreatePostDialog>
  )
}

export function useFilterAsOption(target: Target, blocked?: string) {
  const [open, setOpen] = useState(false)
  const kind = filterAs(target.heard, target.actor)
  const option: PageOption = {
    id: 'filter-as',
    label: kind === 'default' ? 'Label account…' : 'Your label · ' + choices[kind],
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
