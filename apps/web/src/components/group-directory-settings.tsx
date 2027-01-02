'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  groupJoinMode,
  renameGroup,
  setGroupJoinMode,
  setHerdPublicHistory,
  type HeardClient,
} from '@heard/core'
import {
  directoryRequest,
  saveDirectoryImage,
  type DirectoryEntry,
} from '@/lib/client/group-directory'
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
/** New communities start public: findable in Communities search, open to join, unencrypted. */
export const NEW_HERD_DETAILS: GroupDetails = {
  ...DEFAULT_GROUP_DETAILS,
  listed: true,
  joinMode: 'open',
}

export function GroupDetailsFields({
  value,
  onChange,
  onImage,
  onRemoveImage,
  busy = false,
  encrypted = false,
  section = 'all',
  imageUrl,
  nameField,
}: {
  value: GroupDetails
  onChange(value: GroupDetails): void
  onImage(file: File): Promise<void>
  onRemoveImage?: () => Promise<void>
  busy?: boolean
  section?: 'all' | 'profile' | 'privacy'
  imageUrl?: string | null
  nameField?: ReactNode
  /** Whether posts in this community are end-to-end encrypted. */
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
            saveImmediately={!!onRemoveImage}
            onRemove={onRemoveImage ?? (() => onChange({ ...value, imageMxc: null }))}
          >
            {nameField}
          </HerdImageField>
          <label className="block text-sm">
            Description
            <textarea
              aria-label="Community description"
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
              aria-label="Community visibility"
              value={value.listed ? 'listed' : 'private'}
              onChange={(e) => onChange({ ...value, listed: e.target.value === 'listed' })}
              className="mt-2 w-full rounded-lg border bg-transparent p-3"
            >
              <option value="listed">Public — listed in search</option>
              <option value="private">Private — invite or link</option>
            </select>
          </label>
          <label className="block text-sm">
            Joining
            <select
              aria-label="Community joining"
              value={value.joinMode}
              onChange={(e) =>
                onChange({ ...value, joinMode: e.target.value === 'open' ? 'open' : 'approval' })
              }
              className="mt-2 w-full rounded-lg border bg-transparent p-3"
            >
              <option value="approval">Admin approval</option>
              <option value="open">Anyone with the link</option>
            </select>
          </label>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Listed names, descriptions and images are visible to signed-in members. Community images
            are shared metadata.{' '}
            {encrypted
              ? 'Posts are end-to-end encrypted and only community members can read them.'
              : value.listed
                ? 'Posts are not end-to-end encrypted. Anyone signed in can read them in the Communities feed; only members can post, like and comment.'
                : 'Only community members see posts in the app. Posts are not end-to-end encrypted.'}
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
    name: 'community.jpg',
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
  const inDirectory = useRef(false)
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
          inDirectory.current = !!entry
          persisted.current = loaded
          setValue(loaded)
        }
      })
      .catch(() => {
        if (active) setMessage('Could not load community details. Reload to try again.')
      })
    return () => {
      active = false
    }
  }, [heard, roomId, name, mode])
  async function saveImage(file: File | null) {
    const saved = persisted.current
    if (!saved || saving.current) throw new Error('Community is busy')
    saving.current = true
    setBusy(true)
    setMessage('')
    try {
      const imageMxc = file ? await uploadGroupImage(heard, file) : null
      if (file && !imageMxc) throw new Error('Missing image')
      if (inDirectory.current) {
        await saveDirectoryImage(heard, roomId, imageMxc)
      } else {
        // Older communities may have no directory entry. Start with the loaded
        // private defaults, never the edits in the other form fields.
        const { entry } = await directoryRequest(heard, '', { ...saved, roomId, imageMxc })
        if (!entry || entry.imageMxc !== imageMxc) throw new Error('Image not saved')
        inDirectory.current = true
      }
      persisted.current = { ...saved, imageMxc }
      setValue((old) => old && { ...old, imageMxc })
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  async function save(section: 'profile' | 'privacy') {
    if (saving.current || !value || !persisted.current || !forms.current[section]?.reportValidity())
      return
    const draft =
      section === 'profile'
        ? {
            ...persisted.current,
            name: value.name,
            description: value.description,
            tags: value.tags,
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
      } else if (draft.name.trim() !== persisted.current.name) {
        await renameGroup(heard.matrix, roomId, draft.name.trim())
      }
      await directoryRequest(heard, '', { ...draft, roomId })
      inDirectory.current = true
      persisted.current = draft
      setMessage(
        section === 'profile' ? 'Community profile saved.' : 'Discovery and privacy saved.',
      )
    } catch {
      setMessage('Could not save all community details. Try again.')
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
          title={section === 'privacy' ? 'Discovery and privacy' : 'Community profile'}
          description={
            section === 'privacy'
              ? 'Choose how people find and join this community.'
              : 'The name, image and interests people see for this community.'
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
                    Community name
                    <input
                      aria-label="Directory community name"
                      maxLength={64}
                      value={value.name}
                      disabled={busy}
                      onChange={(event) => setValue({ ...value, name: event.target.value })}
                      className="mt-2 w-full rounded-lg border bg-transparent p-3"
                    />
                  </label>
                }
                onImage={saveImage}
                onRemoveImage={() => saveImage(null)}
              />
              <button
                type="submit"
                disabled={busy || !value.name.trim()}
                className="heard-glass-action min-h-11 px-4 py-2 disabled:opacity-50"
              >
                {section === 'profile' ? 'Save community profile' : 'Save discovery and privacy'}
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
