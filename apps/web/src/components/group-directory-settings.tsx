'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  groupJoinMode,
  renameGroup,
  setGroupJoinMode,
  setHerdPublicHistory,
  type HeardClient,
} from '@heard/core'
import { directoryRequest, type DirectoryEntry } from '@/lib/client/group-directory'
import { prepareAvatar } from '@/lib/client/images'
import { useMediaUrl } from '@/lib/client/media'
import { SettingsSection } from '@/components/workspace-layout'
import { HerdTagsField } from './herd-tags'
import { HerdImageField } from './herd-image-field'

export type GroupDetails = Omit<DirectoryEntry, 'roomId'>
export const DEFAULT_GROUP_DETAILS: GroupDetails = {
  name: '',
  description: '',
  tags: [],
  imageMxc: null,
  listed: false,
  joinMode: 'approval',
}
/** New herds start public: findable in Herds search, open to join, unencrypted. */
export const NEW_HERD_DETAILS: GroupDetails = {
  ...DEFAULT_GROUP_DETAILS,
  listed: true,
  joinMode: 'open',
}

export function GroupDetailsFields({
  value,
  onChange,
  onImage,
  busy = false,
  encrypted = false,
  section = 'all',
  imageUrl,
  nameField,
}: {
  value: GroupDetails
  onChange(value: GroupDetails): void
  onImage(file: File): Promise<void>
  busy?: boolean
  section?: 'all' | 'profile' | 'privacy'
  imageUrl?: string | null
  nameField?: ReactNode
  /** Whether posts in this herd are end-to-end encrypted. */
  encrypted?: boolean
}) {
  return (
    <div className="space-y-4">
      {section !== 'privacy' && (
        <>
          <HerdImageField
            image={imageUrl}
            hasImage={Boolean(value.imageMxc)}
            disabled={busy}
            onImage={onImage}
            onRemove={() => onChange({ ...value, imageMxc: null })}
          >
            {nameField}
          </HerdImageField>
          <label className="block text-sm">
            Description
            <textarea
              aria-label="Herd description"
              maxLength={1000}
              value={value.description}
              onChange={(e) => onChange({ ...value, description: e.target.value })}
              className="mt-2 min-h-24 w-full rounded-lg border bg-transparent p-3"
            />
          </label>
          <HerdTagsField
            value={value.tags}
            disabled={busy}
            onChange={(tags) => onChange({ ...value, tags })}
          />
        </>
      )}
      {section !== 'profile' && (
        <>
          <label className="block text-sm">
            Visibility
            <select
              aria-label="Herd visibility"
              value={value.listed ? 'listed' : 'private'}
              onChange={(e) => onChange({ ...value, listed: e.target.value === 'listed' })}
              className="mt-2 w-full rounded-lg border bg-transparent p-3"
            >
              <option value="listed">
                Public — anyone signed in can find it and read its posts
              </option>
              <option value="private">Private — invitation or link only</option>
            </select>
          </label>
          <label className="block text-sm">
            Joining
            <select
              aria-label="Herd joining"
              value={value.joinMode}
              onChange={(e) =>
                onChange({ ...value, joinMode: e.target.value === 'open' ? 'open' : 'approval' })
              }
              className="mt-2 w-full rounded-lg border bg-transparent p-3"
            >
              <option value="approval">An admin approves requests</option>
              <option value="open">Anyone with access to the link can join</option>
            </select>
          </label>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Listed names, descriptions and images are visible to signed-in members. Herd images are
            shared metadata.{' '}
            {encrypted
              ? 'Posts are end-to-end encrypted and only herd members can read them.'
              : value.listed
                ? 'Posts are not end-to-end encrypted. Anyone signed in can read them in the Herds feed; only members can post, like and comment.'
                : 'Only herd members see posts in the app. Posts are not end-to-end encrypted.'}
          </p>
        </>
      )}
    </div>
  )
}
export async function uploadGroupImage(heard: HeardClient, file: File): Promise<string> {
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose an image under 10 MB.')
  const image = await prepareAvatar(file)
  const result = await heard.matrix.uploadContent(image.blob, {
    type: image.mimetype,
    name: 'herd.jpg',
    includeFilename: false,
  })
  return result.content_uri
}
export function GroupDirectorySettings({
  heard,
  roomId,
  name,
  id,
  children,
}: {
  children?: ReactNode
  heard: HeardClient
  roomId: string
  name: string
  id?: string
}) {
  const forms = useRef<Partial<Record<'profile' | 'privacy', HTMLFormElement | null>>>({})
  const persisted = useRef<GroupDetails | null>(null)
  const saving = useRef(false)
  const [value, setValue] = useState<GroupDetails | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [feedbackSection, setFeedbackSection] = useState<'profile' | 'privacy' | null>(null)
  const room = heard.matrix.getRoom(roomId)
  const mode = room ? groupJoinMode(room) : 'approval'
  const image = useMediaUrl(heard, value?.imageMxc ?? null, null)
  useEffect(() => {
    if (saving.current) return
    let active = true
    directoryRequest(heard, `?roomId=${encodeURIComponent(roomId)}`)
      .then(({ entry }) => {
        if (active) {
          const loaded = { ...(entry ?? DEFAULT_GROUP_DETAILS), name, joinMode: mode }
          persisted.current = loaded
          setValue(loaded)
        }
      })
      .catch(() => {
        if (active) setMessage('Could not load herd details. Reload to try again.')
      })
    return () => {
      active = false
    }
  }, [heard, roomId, name, mode])
  async function save(section: 'profile' | 'privacy') {
    if (!value || !persisted.current || !forms.current[section]?.reportValidity()) return
    const draft =
      section === 'profile'
        ? {
            ...persisted.current,
            name: value.name,
            description: value.description,
            tags: value.tags,
            imageMxc: value.imageMxc,
          }
        : { ...persisted.current, listed: value.listed, joinMode: value.joinMode }
    setFeedbackSection(section)
    saving.current = true
    setBusy(true)
    setMessage('')
    try {
      // Privacy changes must not publish unsaved profile edits (or vice versa).
      if (section === 'privacy') {
        if (!draft.listed) await directoryRequest(heard, '', { ...draft, roomId })
        await setGroupJoinMode(heard.matrix, roomId, draft.joinMode)
        if (room && !room.hasEncryptionStateEvent())
          await setHerdPublicHistory(heard.matrix, roomId, draft.listed)
      } else await renameGroup(heard.matrix, roomId, draft.name.trim())
      await directoryRequest(heard, '', { ...draft, roomId })
      persisted.current = draft
      setMessage(section === 'profile' ? 'Herd profile saved.' : 'Discovery and privacy saved.')
    } catch {
      setMessage('Could not save all herd details. Try again.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return (
    <>
      {(['privacy', 'profile'] as const).map((section) => (
        <SettingsSection
          key={section}
          id={section === 'privacy' ? id : 'herd-profile'}
          title={section === 'privacy' ? 'Discovery and privacy' : 'Herd profile'}
          description={
            section === 'privacy'
              ? 'Choose how people find and join this herd.'
              : 'The name, image and interests people see for this herd.'
          }
        >
          {value && (
            <form
              ref={(element) => {
                forms.current[section] = element
              }}
              className="workspace-form space-y-4"
              onSubmit={(event) => {
                event.preventDefault()
                void save(section)
              }}
            >
              <GroupDetailsFields
                value={value}
                onChange={setValue}
                section={section}
                imageUrl={image}
                busy={busy}
                encrypted={Boolean(room?.hasEncryptionStateEvent())}
                nameField={
                  <label className="block text-sm">
                    Herd name
                    <input
                      aria-label="Directory herd name"
                      maxLength={64}
                      value={value.name}
                      disabled={busy}
                      onChange={(event) => setValue({ ...value, name: event.target.value })}
                      className="mt-2 w-full rounded-lg border bg-transparent p-3"
                    />
                  </label>
                }
                onImage={async (file) => {
                  setBusy(true)
                  try {
                    const imageMxc = await uploadGroupImage(heard, file)
                    setValue((old) => (old ? { ...old, imageMxc } : old))
                  } finally {
                    setBusy(false)
                  }
                }}
              />
              <button
                type="submit"
                disabled={busy || !value.name.trim()}
                className="heard-glass-action min-h-11 px-4 py-2 disabled:opacity-50"
              >
                {section === 'profile' ? 'Save herd profile' : 'Save discovery and privacy'}
              </button>
            </form>
          )}
          {message && (!feedbackSection || feedbackSection === section) && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
          {section === 'profile' && children}
        </SettingsSection>
      ))}
    </>
  )
}
