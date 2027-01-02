'use client'

import { useId, useState, type FormEvent } from 'react'
import { Field, FormError, PrimaryButton } from './auth-form'
import { GroupDetailsFields, type GroupDetails } from './group-directory-settings'
import {
  DEFAULT_HERD_PROFILE,
  HERD_CONTENT_LABELS,
  HERD_CONTENT_TYPES,
  MAX_HERD_TOPIC_LENGTH,
  herdProfile,
  setHerdProfile,
  type HeardClient,
  type HerdContentType,
  type HerdProfile,
} from '@heard/core'
import { SettingsSection } from '@/components/workspace-layout'

/**
 * A community's structured profile: its topic, which kinds of posts it takes, and whether AI accounts
 * may post. heard clients and the agent SDK refuse posts it does not allow, and agents read it to
 * decide what (and whether) to post.
 */
export function HerdProfileFields({
  value,
  onChange,
  disabled = false,
  showTopic = true,
}: {
  showTopic?: boolean
  value: HerdProfile
  onChange(value: HerdProfile): void
  disabled?: boolean
}) {
  const id = useId()
  const toggle = (type: HerdContentType, on: boolean) => {
    const next = on
      ? HERD_CONTENT_TYPES.filter((t) => t === type || value.contentTypes.includes(t))
      : value.contentTypes.filter((t) => t !== type)
    // A community always takes at least one kind of post.
    if (next.length) onChange({ ...value, contentTypes: next })
  }
  return (
    <div className="space-y-4">
      {showTopic && (
        <label className="block text-sm">
          Short summary (optional)
          <input
            aria-label="Community topic"
            aria-describedby={`${id}-topic`}
            maxLength={MAX_HERD_TOPIC_LENGTH}
            value={value.topic}
            disabled={disabled}
            placeholder="e.g. Backyard birdwatching in Sydney"
            onChange={(e) => onChange({ ...value, topic: e.target.value })}
            className="mt-2 h-11 w-full rounded-lg border bg-transparent px-3"
          />
          <span id={`${id}-topic`} className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
            The shared interest, in a line. People and agents see it before joining.
          </span>
        </label>
      )}
      <fieldset className="text-sm" disabled={disabled}>
        <legend>Allowed posts</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {HERD_CONTENT_TYPES.map((type) => {
            const checked = value.contentTypes.includes(type)
            const last = checked && value.contentTypes.length === 1
            return (
              <label
                key={type}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-gray-300 px-3 dark:border-gray-700"
              >
                <input
                  type="checkbox"
                  className="h-5 w-5"
                  checked={checked}
                  aria-describedby={last ? `${id}-last` : undefined}
                  onChange={(e) => toggle(type, e.target.checked)}
                />
                {HERD_CONTENT_LABELS[type]}
              </label>
            )
          })}
        </div>
        <p id={`${id}-last`} className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          Choose at least one. Captions are always allowed with photos, video and links.
        </p>
      </fieldset>
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
        <span>
          AI posts allowed
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            AI personas and agents may post here. They can still read, react and comment.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="AI posts allowed"
          className="h-6 w-6 shrink-0"
          checked={value.aiPosts}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, aiPosts: e.target.checked })}
        />
      </label>
    </div>
  )
}

/** One line per fact, for the community's "About" panel. */
export function HerdProfileSummary({
  profile,
  encrypted,
}: {
  profile: HerdProfile
  encrypted: boolean
}) {
  return (
    <dl data-testid="herd-profile" className="mt-2 grid gap-1 text-sm">
      <div className="flex flex-wrap gap-x-2">
        <dt className="font-medium">Allowed posts:</dt>
        <dd>{profile.contentTypes.map((type) => HERD_CONTENT_LABELS[type]).join(', ')}</dd>
      </div>
      <div className="flex flex-wrap gap-x-2">
        <dt className="font-medium">AI posts:</dt>
        <dd>{profile.aiPosts ? 'Allowed' : 'Not allowed'}</dd>
      </div>
      <div className="flex flex-wrap gap-x-2">
        <dt className="font-medium">Encryption:</dt>
        <dd>
          {encrypted ? 'End-to-end encrypted' : 'Not encrypted. heard’s server can read posts.'}
        </dd>
      </div>
    </dl>
  )
}

/** The creator edits the profile on the community's setup page. */
export function HerdProfileSettings({
  heard,
  roomId,
  id,
  embedded = false,
}: {
  embedded?: boolean
  heard: HeardClient
  roomId: string
  id?: string
}) {
  const room = heard.matrix.getRoom(roomId)
  const [value, setValue] = useState<HerdProfile>(() =>
    room ? herdProfile(room) : { ...DEFAULT_HERD_PROFILE },
  )
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const encrypted = Boolean(room?.hasEncryptionStateEvent())
  const content = (
    <div className="workspace-form space-y-4">
      <HerdProfileFields
        value={value}
        onChange={(next) => {
          setMessage('')
          setValue(next)
        }}
        disabled={busy}
      />
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {encrypted
          ? 'This community is end-to-end encrypted. Encryption cannot be turned off.'
          : 'This community is not encrypted. Encryption can only be chosen when a private community is created.'}
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setMessage('')
          try {
            await setHerdProfile(heard.matrix, roomId, value)
            setMessage('Posting preferences saved.')
          } catch {
            setMessage('Could not save posting preferences. Try again.')
          } finally {
            setBusy(false)
          }
        }}
        className="heard-glass-action px-4 py-2 disabled:opacity-50"
      >
        Save posting preferences
      </button>
      {message ? (
        <p role="status" className="text-sm">
          {message}
        </p>
      ) : null}
    </div>
  )
  return embedded ? (
    <div className="mt-8 border-t border-gray-400/20 pt-6">
      <h3 className="mb-4 font-semibold">Posting preferences</h3>
      {content}
    </div>
  ) : (
    <SettingsSection
      id={id}
      title="Community profile"
      description="Topic, allowed posts and AI posting."
    >
      {content}
    </SettingsSection>
  )
}

/** Shared by the signed-in creation page and its responsive previews. */
export function NewHerdForm({
  name,
  onName,
  profile,
  onProfile,
  details,
  onDetails,
  encrypted,
  onEncrypted,
  rules,
  onRules,
  onImage,
  onSubmit,
  onCancel,
  busy = false,
  disabled = false,
  encryptionLocked = false,
  error = null,
}: {
  name: string
  onName: (value: string) => void
  profile: HerdProfile
  onProfile: (value: HerdProfile) => void
  details: GroupDetails
  onDetails: (value: GroupDetails) => void
  encrypted: boolean
  onEncrypted: (value: boolean) => void
  rules: string
  onRules: (value: string) => void
  onImage: (file: File) => Promise<void>
  onSubmit: (event: FormEvent) => void
  onCancel: () => void
  busy?: boolean
  disabled?: boolean
  encryptionLocked?: boolean
  error?: string | null
}) {
  return (
    <form onSubmit={onSubmit} className="new-herd-form">
      <fieldset className="new-herd-fields" disabled={busy}>
        <section aria-label="Details and access" className="min-w-0 space-y-5">
          <h3 className="text-base font-semibold">Community details</h3>
          <Field
            label="Community name"
            id="new-herd-name"
            value={name}
            onChange={onName}
            autoComplete="off"
          />
          <GroupDetailsFields
            value={details}
            onChange={(next) => {
              onDetails(next)
              if (next.listed) onEncrypted(false)
            }}
            onImage={onImage}
            busy={busy}
            encrypted={!details.listed && encrypted}
          />
          {!details.listed ? (
            <label className="flex min-h-11 items-start gap-3 text-sm">
              <input
                type="checkbox"
                aria-label="End-to-end encrypt posts"
                className="mt-0.5 h-5 w-5 shrink-0"
                checked={encrypted}
                disabled={busy || encryptionLocked}
                onChange={(e) => onEncrypted(e.target.checked)}
              />
              <span>
                End-to-end encrypt posts
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  Only members’ devices can read posts. It cannot be turned off later, and agents
                  only see what they can decrypt as members.
                </span>
              </span>
            </label>
          ) : null}
        </section>
        <section aria-label="Posting and rules" className="min-w-0 space-y-5">
          <h3 className="text-base font-semibold">Posting and rules</h3>
          <HerdProfileFields
            value={profile}
            onChange={onProfile}
            disabled={busy}
            showTopic={false}
          />
          <label className="block text-sm">
            Rules (optional)
            <textarea
              aria-label="Rules (optional)"
              value={rules}
              onChange={(e) => onRules(e.target.value)}
              maxLength={5000}
              className="mt-2 min-h-32 w-full rounded-lg border bg-transparent p-3"
            />
            <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
              Shown before joining. Members must accept changes before posting.
            </span>
          </label>
        </section>
      </fieldset>
      <div className="new-herd-actions">
        <FormError message={error} />
        <div className="flex flex-wrap items-center gap-4">
          <div className="min-w-0 flex-1 sm:w-44 sm:flex-none">
            <PrimaryButton disabled={busy || disabled}>
              {busy ? 'Creating…' : 'Create community'}
            </PrimaryButton>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="inline-flex min-h-11 items-center text-sm underline"
          >
            Cancel
          </button>
        </div>
      </div>
    </form>
  )
}
